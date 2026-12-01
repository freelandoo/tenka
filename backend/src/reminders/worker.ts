import { getPool, withActor } from '../db/pool';
import { listGroups } from '../whatsapp/evolution';
import { deliver, requireConnectedInstance } from '../whatsapp/outbound';
import { getConversation } from '../whatsapp/repo';
import type { ReminderSection } from './contracts';
import { localDate } from './preview';
import { buildReminderReport } from './report';

interface DueReminder {
  id: string;
  name: string;
  cadence: 'daily' | 'weekly';
  weekdays: number[];
  local_time: string;
  time_zone: string;
  section_keys: ReminderSection[];
  target_conversation_id: string | null;
  group_jid: string | null;
  group_name: string | null;
  enabled: boolean;
  enabled_at: Date | string | null;
}

const dueSelect = `select r.id, r.name, r.cadence, r.weekdays, r.local_time,
  r.time_zone, r.section_keys, r.target_conversation_id, r.enabled, r.enabled_at,
  c.remote_jid as group_jid, c.push_name as group_name
  from public.internal_reminders r
  left join public.wa_conversations c on c.id = r.target_conversation_id`;

function localClock(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(at);
}

function minutes(clock: string): number {
  const [hour, minute] = clock.slice(0, 5).split(':').map(Number);
  return hour! * 60 + minute!;
}

/** Calcula o dia da ocorrência no fuso do próprio lembrete. */
export function dueDate(reminder: DueReminder, now: Date): string | null {
  if (!reminder.enabled) return null;
  const date = localDate(now, reminder.time_zone);
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
  if (!reminder.weekdays.includes(weekday)) return null;
  const scheduledTime = reminder.local_time.slice(0, 5);
  if (localClock(now, reminder.time_zone) < scheduledTime) return null;
  if (reminder.enabled_at) {
    const enabledAt = new Date(reminder.enabled_at);
    if (localDate(enabledAt, reminder.time_zone) === date
      && localClock(enabledAt, reminder.time_zone) > scheduledTime) {
      return null; // ativar após o horário começa no próximo dia elegível
    }
  }
  return date;
}

interface Claimed { id: string; reminder: DueReminder; date: string; kind: 'scheduled' | 'test' }

async function claim(reminderId: string, now: Date): Promise<Claimed | null> {
  return withActor(null, async (db) => {
    const { rows } = await db.query<DueReminder>(
      `${dueSelect} where r.id = $1 for update of r`, [reminderId]);
    const reminder = rows[0];
    const date = reminder && dueDate(reminder, now);
    if (!reminder || !date) return null;
    const inserted = await db.query<{ id: string }>(
      `insert into public.internal_reminder_deliveries
        (reminder_id, reminder_name, local_date, local_time, time_zone, group_jid, group_name)
       values ($1,$2,$3::date,$4::time,$5,$6,$7)
       on conflict do nothing returning id`,
      [reminder.id, reminder.name, date, reminder.local_time, reminder.time_zone,
        reminder.group_jid ?? '', reminder.group_name ?? ''],
    );
    return inserted.rows[0] ? { id: inserted.rows[0].id, reminder, date, kind: 'scheduled' } : null;
  });
}

/** Pausa entre tentativas de achar o grupo; os testes zeram. */
export const groupRetry = { attempts: 3, delayMs: 3_000 };

/**
 * A lista de grupos do Evolution falha de vez em quando (ex.: logo depois de
 * um deploy, enquanto roda a consulta pesada de participantes) e volta vazia.
 * Tenta de novo antes de dizer que o grupo sumiu.
 */
async function findGroup(cfg: Parameters<typeof listGroups>[0], instanceName: string, jid: string) {
  for (let attempt = 1; attempt <= groupRetry.attempts; attempt += 1) {
    const group = (await listGroups(cfg, instanceName)).find((item) => item.jid === jid);
    if (group || attempt === groupRetry.attempts) return group ?? null;
    await new Promise((resolve) => setTimeout(resolve, groupRetry.delayMs));
  }
  return null;
}

export async function sendTestReminder(reminderId: string, actorId: string, now = new Date()) {
  const claimed = await withActor(actorId, async (db) => {
    const { rows } = await db.query<DueReminder>(
      `${dueSelect} where r.id = $1 for update of r`, [reminderId]);
    const reminder = rows[0];
    if (!reminder) return { error: 'reminder-not-found' } as const;
    const recent = await db.query<{ id: string }>(
      `select id from public.internal_reminder_deliveries
        where reminder_id = $1 and kind = 'test' and claimed_at > $2::timestamptz limit 1`,
      [reminderId, new Date(now.getTime() - 60_000)]);
    if (recent.rows[0]) return { error: 'test-too-soon' } as const;
    const date = localDate(now, reminder.time_zone);
    const { rows: inserted } = await db.query<{ id: string }>(
      `insert into public.internal_reminder_deliveries
        (reminder_id, reminder_name, local_date, local_time, time_zone,
         group_jid, group_name, kind, initiated_by)
       values ($1,$2,$3::date,$4::time,$5,$6,$7,'test',$8) returning id`,
      [reminder.id, reminder.name, date, reminder.local_time, reminder.time_zone,
        reminder.group_jid ?? '', reminder.group_name ?? '', actorId]);
    return { id: inserted[0]!.id, reminder, date, kind: 'test' } as Claimed;
  });
  if ('error' in claimed) return claimed;
  const status = await send(claimed, now);
  return { deliveryId: claimed.id, status };
}

async function finish(id: string, status: 'sent' | 'failed' | 'uncertain', errorCode?: string): Promise<void> {
  await getPool().query(
    `update public.internal_reminder_deliveries
        set status = $2, error_code = $3, finished_at = now()
      where id = $1 and status = 'preparing'`, [id, status, errorCode ?? null]);
}

async function send(claimed: Claimed, now: Date): Promise<'sent' | 'failed' | 'uncertain'> {
  const { id, reminder, date, kind } = claimed;
  let sending = false;
  try {
    if (kind === 'scheduled' && minutes(localClock(now, reminder.time_zone)) - minutes(reminder.local_time) > 60) {
      await finish(id, 'failed', 'horario-perdido');
      return 'failed';
    }
    if (!reminder.target_conversation_id || !reminder.group_jid?.endsWith('@g.us')) {
      await finish(id, 'failed', 'grupo-ausente');
      return 'failed';
    }
    const { cfg, instance } = await requireConnectedInstance();
    const conversation = await getConversation(reminder.target_conversation_id);
    if (!conversation || !conversation.is_group || conversation.instance_id !== instance.id
      || conversation.remote_jid !== reminder.group_jid) {
      await finish(id, 'failed', 'grupo-de-outra-instancia');
      return 'failed';
    }
    const group = await findGroup(cfg, instance.evolution_instance, reminder.group_jid);
    if (!group) {
      await finish(id, 'failed', 'grupo-indisponivel');
      return 'failed';
    }
    const { snapshot, text: summary, valuesAvailable } = await buildReminderReport(
      getPool(), reminder.cadence, date, reminder.time_zone, reminder.section_keys, now);
    if (!valuesAvailable) {
      await finish(id, 'failed', 'dados-indisponiveis');
      return 'failed';
    }
    const body = kind === 'test' ? `🧪 *TESTE — envio manual*\n\n${summary}` : summary;
    await getPool().query(
      `update public.internal_reminder_deliveries
          set snapshot = $2::jsonb, message_text = $3, group_name = $4
        where id = $1 and status = 'preparing'`,
      [id, JSON.stringify(snapshot), body, group.subject],
    );
    const current = await getPool().query<{ enabled: boolean; status: string }>(
      `select r.enabled, d.status from public.internal_reminder_deliveries d
         join public.internal_reminders r on r.id = d.reminder_id where d.id = $1`, [id]);
    if ((kind === 'scheduled' && !current.rows[0]?.enabled)
      || current.rows[0]?.status !== 'preparing') {
      await finish(id, 'failed', 'lembrete-pausado');
      return 'failed';
    }
    // A partir daqui um erro pode significar envio aceito sem resposta. Nunca
    // reexecutamos esta ocorrência; o histórico declara o resultado incerto.
    sending = true;
    const outcome = await withActor(null, (db) => deliver(db, {
      conversation, body, userId: null,
    }));
    const status = outcome.ok ? 'sent' : 'uncertain';
    await finish(id, status, outcome.ok ? undefined : 'envio-nao-confirmado');
    return status;
  } catch (error) {
    await finish(id, sending ? 'uncertain' : 'failed',
      sending ? 'execucao-nao-confirmada' : 'preparacao-indisponivel');
    throw error;
  }
}

let timer: NodeJS.Timeout | null = null;
let running = false;

export async function runReminderWorker(now = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    // Um processo derrubado entre a reserva e a confirmação não reenvia a
    // mesma mensagem. O operador vê a ocorrência como não confirmada.
    await getPool().query(
      `update public.internal_reminder_deliveries
          set status = 'uncertain', error_code = 'processo-interrompido', finished_at = now()
        where status = 'preparing' and claimed_at < now() - interval '10 minutes'`,
    );
    const { rows } = await getPool().query<DueReminder>(
      `${dueSelect} where r.enabled order by r.id`);
    const errors: unknown[] = [];
    for (const reminder of rows) {
      try {
        if (!dueDate(reminder, now)) continue;
        const claimed = await claim(reminder.id, now);
        if (claimed) await send(claimed, now);
      } catch (error) { errors.push(error); }
    }
    if (errors.length) throw new AggregateError(errors, 'Falha em lembretes internos');
  } finally {
    running = false;
  }
}

export const reminderWorker = {
  start(onError: (error: unknown) => void): void {
    if (timer) return;
    const tick = () => void runReminderWorker().catch(onError);
    setTimeout(tick, 5_000).unref();
    timer = setInterval(tick, 30_000);
  },
  stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
  },
};
