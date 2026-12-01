import { getPool, withActor } from '../db/pool';
import { localDate } from '../reminders/preview';
import { sendPersonalText } from '../whatsapp/outbound';
import { collectPersonalDigest, renderPersonalDigest } from './digest';
import { dueTimes, REPORT_TIME_ZONE, type PersonalSchedule } from './schedule';

interface Recipient extends PersonalSchedule {
  user_id: string;
  name: string;
  phone: string | null;
  active: boolean;
  role: string;
}

interface Claimed { id: string; userId: string; name: string; phone: string; date: string; time: string }

async function claim(userId: string, time: string, now: Date): Promise<Claimed | null> {
  return withActor(null, async (db) => {
    const { rows } = await db.query<Recipient>(
      `select s.*, p.name, p.active, p.role from public.personal_report_settings s
         join public.profiles p on p.id = s.user_id
        where s.user_id = $1 for update of s`, [userId]);
    const recipient = rows[0];
    if (!recipient || !recipient.active || !['admin', 'staff'].includes(recipient.role)
      || !recipient.phone || !dueTimes(recipient, now).includes(time)) return null;
    const date = localDate(now, REPORT_TIME_ZONE);
    const inserted = await db.query<{ id: string }>(
      `insert into public.personal_report_deliveries (user_id, local_date, local_time, phone)
       values ($1,$2::date,$3::time,$4) on conflict do nothing returning id`,
      [userId, date, time, recipient.phone]);
    return inserted.rows[0] ? {
      id: inserted.rows[0].id, userId, name: recipient.name, phone: recipient.phone, date, time,
    } : null;
  });
}

async function finish(id: string, status: 'sent' | 'failed' | 'uncertain', errorCode?: string): Promise<void> {
  await getPool().query(
    `update public.personal_report_deliveries
        set status = $2, error_code = $3, finished_at = now()
      where id = $1 and status = 'preparing'`, [id, status, errorCode ?? null]);
}

async function send(claimed: Claimed, now: Date): Promise<void> {
  let sending = false;
  try {
    const digest = await collectPersonalDigest(getPool(), claimed.userId, claimed.date, claimed.name, now);
    const body = renderPersonalDigest(digest);
    const { rows } = await getPool().query<{ eligible: boolean }>(
      `select (s.enabled and s.phone = $2 and s.verified_at is not null
                and $3::time = any(s.local_times) and p.active and p.role in ('admin','staff')) as eligible
         from public.personal_report_settings s
         join public.profiles p on p.id = s.user_id where s.user_id = $1`,
      [claimed.userId, claimed.phone, claimed.time]);
    if (!rows[0]?.eligible) {
      await finish(claimed.id, 'failed', 'preferencia-alterada');
      return;
    }
    sending = true;
    await sendPersonalText(claimed.phone, body);
    await finish(claimed.id, 'sent');
  } catch (error) {
    await finish(claimed.id, sending ? 'uncertain' : 'failed',
      sending ? 'envio-nao-confirmado' : 'preparacao-indisponivel');
    throw error;
  }
}

let timer: NodeJS.Timeout | null = null;
let running = false;

export async function runPersonalReportWorker(now = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    await getPool().query(
      `update public.personal_report_deliveries
          set status = 'uncertain', error_code = 'processo-interrompido', finished_at = now()
        where status = 'preparing' and claimed_at < now() - interval '10 minutes'`);
    const { rows } = await getPool().query<Recipient>(
      `select s.*, p.name, p.active, p.role from public.personal_report_settings s
         join public.profiles p on p.id = s.user_id
        where s.enabled and s.verified_at is not null and p.active
          and p.role in ('admin','staff') order by s.user_id`);
    const errors: unknown[] = [];
    for (const recipient of rows) {
      for (const time of dueTimes(recipient, now)) {
        try {
          const claimed = await claim(recipient.user_id, time, now);
          if (claimed) await send(claimed, now);
        } catch (error) { errors.push(error); }
      }
    }
    if (errors.length) throw new AggregateError(errors, 'Falha em relatórios pessoais');
  } finally {
    running = false;
  }
}

export const personalReportWorker = {
  start(onError: (error: unknown) => void): void {
    if (timer) return;
    const tick = () => void runPersonalReportWorker().catch(onError);
    setTimeout(tick, 7_000).unref();
    timer = setInterval(tick, 30_000);
  },
  stop(): void {
    if (timer) clearInterval(timer);
    timer = null;
  },
};
