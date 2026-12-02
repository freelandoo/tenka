import { getPool } from '../db/pool';
import { generateOccurrences } from '../modules/dailySeries';
import { localDate } from '../reminders/preview';
import { sendPersonalText } from '../whatsapp/outbound';

// Avisos dos post-its da diária no WhatsApp pessoal do responsável (0079).
// Só post-its ainda em Planejamento, com horário e avisos. Execução = feito,
// então mover o post-it para lá cancela o que ainda não saiu.

const TIME_ZONE = 'America/Sao_Paulo';
/** Aviso com mais atraso que isso é pulado: chegar depois da hora não ajuda. */
const LATE_MINUTES = 5;

interface Due {
  task_id: string;
  title: string;
  start_time: string;
  offset_minutes: number;
  due_at: Date;
  user_id: string | null;
  phone: string | null;
  project_name: string | null;
}

export function formatOffset(minutes: number): string {
  if (minutes >= 1440) return '1 dia';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

export function renderReminder(due: Pick<Due, 'title' | 'start_time' | 'offset_minutes' | 'project_name'>): string {
  const lines = [
    `⏰ Em ${formatOffset(due.offset_minutes)} (${due.start_time.slice(0, 5)}): ${due.title}`,
  ];
  if (due.project_name) lines.push(`Projeto: ${due.project_name}`);
  return lines.join('\n');
}

async function findDue(): Promise<Due[]> {
  const { rows } = await getPool().query<Due>(
    `with due as (
       select t.id as task_id, t.title, t.start_time::text, o.offset_minutes::int as offset_minutes,
              ((t.day + t.start_time) at time zone $1::text) - make_interval(mins => o.offset_minutes) as due_at,
              t.assignee_id, t.project_id
         from public.daily_tasks t
         cross join lateral unnest(t.reminder_offsets) as o(offset_minutes)
        where t.row_key = 'planejamento' and t.start_time is not null
          and t.day between timezone($1::text, now())::date - 1 and timezone($1::text, now())::date + 2)
     select d.task_id, d.title, d.start_time, d.offset_minutes, d.due_at,
            p.id as user_id, s.phone, pr.name as project_name
       from due d
       left join public.profiles p
              on p.id = d.assignee_id and p.active and p.role in ('admin', 'staff')
       left join public.personal_report_settings s
              on s.user_id = p.id and s.verified_at is not null
       left join public.projects pr on pr.id = d.project_id
      where d.due_at <= now() and d.due_at > now() - make_interval(mins => $2)
        and not exists (select 1 from public.daily_task_reminders r
                         where r.task_id = d.task_id and r.offset_minutes = d.offset_minutes
                           and r.due_at = d.due_at)`,
    [TIME_ZONE, LATE_MINUTES],
  );
  return rows;
}

/** Reserva o envio; null se outra réplica já reservou. */
async function claim(due: Due): Promise<string | null> {
  const noPhone = !due.phone;
  const { rows } = await getPool().query<{ id: string }>(
    `insert into public.daily_task_reminders
       (task_id, offset_minutes, due_at, user_id, phone, status, error_code, finished_at)
     values ($1, $2, $3, $4, $5, $6, $7, case when $8 then now() end)
     on conflict do nothing returning id`,
    [due.task_id, due.offset_minutes, due.due_at, due.user_id, due.phone,
     noPhone ? 'failed' : 'preparing', noPhone ? 'sem-numero-verificado' : null, noPhone],
  );
  return noPhone ? null : rows[0]?.id ?? null;
}

async function finish(id: string, status: 'sent' | 'uncertain', errorCode?: string): Promise<void> {
  await getPool().query(
    `update public.daily_task_reminders set status = $2, error_code = $3, finished_at = now()
      where id = $1 and status = 'preparing'`,
    [id, status, errorCode ?? null],
  );
}

let timer: NodeJS.Timeout | null = null;
let running = false;

export async function runDailyReminderWorker(now = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    await getPool().query(
      `update public.daily_task_reminders
          set status = 'uncertain', error_code = 'processo-interrompido', finished_at = now()
        where status = 'preparing' and claimed_at < now() - interval '10 minutes'`);
    // Garante as ocorrências de hoje e amanhã mesmo sem ninguém abrir o mural.
    const tomorrow = new Date(now.getTime() + 2 * 86_400_000);
    await generateOccurrences(localDate(tomorrow, TIME_ZONE));

    const errors: unknown[] = [];
    for (const due of await findDue()) {
      const id = await claim(due).catch((error) => { errors.push(error); return null; });
      if (!id) continue;
      try {
        await sendPersonalText(due.phone!, renderReminder(due));
        await finish(id, 'sent');
      } catch (error) {
        // A Evolution pode ter aceitado sem confirmar: não reenviamos.
        await finish(id, 'uncertain', 'envio-nao-confirmado').catch(() => {});
        errors.push(error);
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
