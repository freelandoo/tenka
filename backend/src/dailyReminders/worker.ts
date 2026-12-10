import { getPool } from '../db/pool';
import { generateOccurrences } from '../modules/dailySeries';
import { localDate } from '../reminders/preview';
import { messageText } from '../whatsapp/messageFormat';
import { listGroups } from '../whatsapp/evolution';
import {
  requireConnectedInstance,
  sendGroupText,
  sendPersonalText,
  WhatsappUnavailable,
} from '../whatsapp/outbound';
import { clientOfGroups } from './groups';

// Avisos dos post-its da diária: WhatsApp pessoal escolhido e/ou grupos.
// Só post-its ainda em Planejamento, com horário e avisos.
// Execução = feito, então mover o post-it para lá cancela o que não saiu.

const TIME_ZONE = 'America/Sao_Paulo';
/** Aviso com mais atraso que isso é pulado: chegar depois da hora não ajuda. */
const LATE_MINUTES = 5;
/** Intervalo entre envios a grupos: rajada para muitos grupos arrisca bloqueio. */
const GROUP_GAP_MS = 3_000;
const PERSONAL = 'pessoal';

interface Due {
  task_id: string;
  title: string;
  start_time: string;
  offset_minutes: number;
  due_at: Date;
  user_id: string | null;
  assignee_user_id: string | null;
  user_name: string | null;
  phone: string | null;
  project_name: string | null;
  notify_assignee: boolean;
  groups: string[];
  confirmed_groups: string[];
}

export function formatOffset(minutes: number): string {
  if (minutes >= 1440) return '1 dia';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** No grupo a mensagem diz quem é o responsável; no pessoal, não precisa. */
export function renderReminder(
  due: Pick<Due, 'title' | 'start_time' | 'offset_minutes' | 'project_name'> & { user_name?: string | null },
): string {
  const timing = `⏰ *${due.start_time.slice(0, 5)}* · em ${formatOffset(due.offset_minutes)}`;
  const details = [];
  if (due.user_name) details.push(`Responsável: ${messageText(due.user_name)}`);
  if (due.project_name) details.push(`Projeto: ${messageText(due.project_name)}`);
  return [`*${messageText(due.title)}*\n${timing}`, ...(details.length ? [details.join('\n')] : [])].join('\n\n');
}

async function findDue(): Promise<Due[]> {
  const { rows } = await getPool().query<Due>(
    `with due as (
       select t.id as task_id, t.title, t.start_time::text, o.offset_minutes::int as offset_minutes,
              ((t.day + t.start_time) at time zone $1::text) - make_interval(mins => o.offset_minutes) as due_at,
              t.assignee_id, t.project_id, t.reminder_notify_assignee, t.reminder_groups,
              t.reminder_personal_user_id,
              t.reminder_confirmed_groups
         from public.daily_tasks t
         cross join lateral unnest(t.reminder_offsets) as o(offset_minutes)
        where t.row_key = 'planejamento' and t.start_time is not null
          and (t.reminder_notify_assignee or cardinality(t.reminder_groups) > 0)
          and t.day between timezone($1::text, now())::date - 1 and timezone($1::text, now())::date + 2)
     select d.task_id, d.title, d.start_time, d.offset_minutes, d.due_at,
            r.id as user_id, p.id as assignee_user_id, p.name as user_name,
            s.phone, pr.name as project_name,
            d.reminder_notify_assignee as notify_assignee, d.reminder_groups as groups,
            d.reminder_confirmed_groups as confirmed_groups
       from due d
       left join public.profiles p
              on p.id = d.assignee_id and p.active and p.role in ('admin', 'staff')
       left join public.profiles r
              on r.id = coalesce(d.reminder_personal_user_id, d.assignee_id)
             and r.active and r.role in ('admin', 'staff')
       left join public.personal_report_settings s
              on s.user_id = r.id and s.verified_at is not null
       left join public.projects pr on pr.id = d.project_id
      where d.due_at <= now() and d.due_at > now() - make_interval(mins => $2)`,
    [TIME_ZONE, LATE_MINUTES],
  );
  return rows;
}

interface Target { key: string; to: string | null; groupName: string | null; blocked: string | null }

/** Reserva o envio; null se já existe ou se nasce bloqueado (falha registrada). */
async function claim(due: Due, target: Target): Promise<string | null> {
  const { rows } = await getPool().query<{ id: string }>(
    `insert into public.daily_task_reminders
       (task_id, offset_minutes, due_at, target, group_name, user_id, phone, status, error_code, finished_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, case when $9::text is null then null else now() end)
     on conflict do nothing returning id`,
    [due.task_id, due.offset_minutes, due.due_at, target.key, target.groupName,
     target.key === PERSONAL ? due.user_id : due.assignee_user_id,
     target.key === PERSONAL ? due.phone : null,
     target.blocked ? 'failed' : 'preparing', target.blocked],
  );
  return target.blocked ? null : rows[0]?.id ?? null;
}

async function finish(id: string, status: 'sent' | 'failed' | 'uncertain', errorCode?: string): Promise<void> {
  await getPool().query(
    `update public.daily_task_reminders set status = $2, error_code = $3, finished_at = now()
      where id = $1 and status = 'preparing'`,
    [id, status, errorCode ?? null],
  );
}

/** Nome atual de cada grupo; vazio quando o WhatsApp limita a consulta. */
async function groupNames(): Promise<Map<string, string>> {
  try {
    const { cfg, instance } = await requireConnectedInstance();
    return new Map((await listGroups(cfg, instance.evolution_instance)).map((g) => [g.jid, g.subject]));
  } catch {
    return new Map();
  }
}

async function targetsFor(due: Due, names: Map<string, string>, clients: Map<string, string>): Promise<Target[]> {
  const targets: Target[] = [];
  if (due.notify_assignee) {
    targets.push({ key: PERSONAL, to: due.phone, groupName: null,
      blocked: due.phone ? null : 'sem-numero-verificado' });
  }
  for (const jid of due.groups) {
    let blocked: string | null = null;
    // Lista vazia = consulta limitada: segue com o JID salvo e deixa a Evolution decidir.
    if (names.size && !names.has(jid)) blocked = 'grupo-indisponivel';
    // Virou grupo de cliente depois de salvo: só volta a avisar após nova confirmação.
    else if (clients.has(jid) && !due.confirmed_groups.includes(jid)) blocked = 'grupo-de-cliente-sem-confirmacao';
    targets.push({ key: jid, to: jid, groupName: names.get(jid) ?? null, blocked });
  }
  return targets;
}

let timer: NodeJS.Timeout | null = null;
let running = false;

export async function runDailyReminderWorker(
  now = new Date(),
  options: { groupGapMs?: number } = {},
): Promise<void> {
  if (running) return;
  running = true;
  const gap = options.groupGapMs ?? GROUP_GAP_MS;
  try {
    await getPool().query(
      `update public.daily_task_reminders
          set status = 'uncertain', error_code = 'processo-interrompido', finished_at = now()
        where status = 'preparing' and claimed_at < now() - interval '10 minutes'`);
    // Garante as ocorrências de hoje e amanhã mesmo sem ninguém abrir o mural.
    const tomorrow = new Date(now.getTime() + 2 * 86_400_000);
    await generateOccurrences(localDate(tomorrow, TIME_ZONE));

    const dues = await findDue();
    const allGroups = [...new Set(dues.flatMap((d) => d.groups))];
    const names = allGroups.length ? await groupNames() : new Map<string, string>();
    const clients = await clientOfGroups(getPool(), allGroups);

    const errors: unknown[] = [];
    let sentToGroup = false;
    for (const due of dues) {
      for (const target of await targetsFor(due, names, clients)) {
        const id = await claim(due, target).catch((error) => { errors.push(error); return null; });
        if (!id) continue;
        const isGroup = target.key !== PERSONAL;
        if (isGroup && sentToGroup && gap > 0) await new Promise((r) => setTimeout(r, gap));
        try {
          if (isGroup) {
            sentToGroup = true;
            await sendGroupText(target.to!, renderReminder(due));
          } else {
            await sendPersonalText(target.to!, renderReminder({ ...due, user_name: null }));
          }
          await finish(id, 'sent');
        } catch (error) {
          // Sem conexão nada saiu; qualquer outro erro pode ser envio aceito
          // sem confirmação, então não reenviamos.
          if (error instanceof WhatsappUnavailable) {
            await finish(id, 'failed', 'whatsapp-indisponivel').catch(() => {});
          } else {
            await finish(id, 'uncertain', 'envio-nao-confirmado').catch(() => {});
          }
          errors.push(error);
        }
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Falha em avisos das diárias');
  } finally {
    running = false;
  }
}

export const dailyReminderWorker = {
  start(onError: (error: unknown) => void): void {
    if (timer) return;
    const tick = () => void runDailyReminderWorker().catch(onError);
    setTimeout(tick, 11_000).unref();
    timer = setInterval(tick, 30_000);
    timer.unref();
  },
  stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
  },
};
