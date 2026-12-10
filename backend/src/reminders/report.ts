import type { Pool } from 'pg';
import type { ReminderCadence, ReminderSection } from './contracts';
import { collectReminderSnapshot, compactBlocks, renderReminderPreview } from './preview';
import { moneyShort } from './sections/format';
import { closedWeeks, collectWeeklySnapshot } from './weekly';

const day = (date: string) => date.split('-').reverse().join('/');

interface ReminderTarget { conversationId: string; reminderId?: string }

const detailSections = [
  { total: 'projects', metric: 'projects_open' },
  { total: 'agenda', metric: 'tasks_pending' },
  { total: 'followup', metric: 'status_pending' },
] as const;

async function companionSections(
  db: Pick<Pool, 'query'>, target: ReminderTarget, date: string, timeZone: string, now: Date,
): Promise<string[]> {
  const { rows } = await db.query<{ metric: string }>(
    `select distinct detail.metric
       from public.internal_reminders r
       join public.wa_conversations c on c.id = r.target_conversation_id
       cross join (values ('projects_list', 'projects_open'), ('agenda_list', 'tasks_pending'),
                         ('agenda_list', 'status_pending')) detail(section, metric)
       left join public.internal_reminder_deliveries d
         on d.reminder_id = r.id and d.local_date = $3::date and d.kind = 'scheduled'
      where r.target_conversation_id = $1 and r.id is distinct from $2::uuid
        and r.cadence = 'daily' and r.enabled and r.time_zone = $4
        and extract(isodow from $3::date)::smallint = any(r.weekdays)
        and detail.section = any(r.section_keys)
        and ((d.status = 'sent' and d.group_jid = c.remote_jid
              and exists (select 1 from jsonb_array_elements(d.snapshot->'indicators') as indicator
                           where indicator->>'key' = detail.metric and indicator->>'value' is not null))
          or (d.id is null
              and (r.enabled_at is null or date_trunc('minute', r.enabled_at at time zone $4) <= ($3::date + r.local_time))
              and ($3::date + r.local_time) >= date_trunc('minute', $5::timestamptz at time zone $4) - interval '60 minutes'))`,
    [target.conversationId, target.reminderId ?? null, date, timeZone, now.toISOString()]);
  return rows.map((row) => row.metric);
}

/**
 * Monta o relatório de um lembrete, diário ou semanal: o mesmo caminho para o
 * envio agendado, o teste e a prévia. No semanal, o "Crescimento semanal"
 * (comparação entre semanas) abre a mensagem e as demais seções vêm depois,
 * calculadas sobre a semana encerrada.
 */
export async function buildReminderReport(
  db: Pick<Pool, 'query'>, cadence: ReminderCadence, date: string, timeZone: string,
  sections: ReminderSection[], now = new Date(), target?: ReminderTarget,
): Promise<{ snapshot: object; text: string; valuesAvailable: boolean }> {
  if (cadence === 'daily') {
    const [daily, companion] = await Promise.all([
      collectReminderSnapshot(db, date, timeZone, sections, now),
      target && detailSections.some(({ total }) => sections.includes(total))
        ? companionSections(db, target, date, timeZone, now).catch(() => []) : Promise.resolve<string[]>([]),
    ]);
    const covered = detailSections.filter(({ metric }) =>
      companion.includes(metric) || daily.indicators.some((item) => item.key === metric && item.value !== null))
      .map(({ total }) => total);
    return { snapshot: daily, text: renderReminderPreview(daily, covered),
      valuesAvailable: daily.indicators.some((item) => item.value !== null) };
  }
  const others = sections.filter((key) => key !== 'weekly_growth');
  const [growth, rest] = await Promise.all([
    sections.includes('weekly_growth') ? collectWeeklySnapshot(db, date, timeZone, now) : null,
    collectReminderSnapshot(db, date, timeZone, others, now, 'weekly'),
  ]);
  const { currentWeek } = closedWeeks(date);
  const received = growth?.metrics.find((metric) => metric.key === 'receipts');
  const text = [
    `*Tenka · semana ${day(currentWeek.from).slice(0, 5)} a ${day(currentWeek.end).slice(0, 5)}*`,
    ...(received ? [received.current === null || received.previous === null ? '💵 *Recebido* — indisponível'
      : `💵 *Recebido* — ${moneyShort(received.current)}\nSemana anterior — ${moneyShort(received.previous)}`] : []),
    ...compactBlocks(rest),
  ].join('\n\n');
  return {
    snapshot: { growth, sections: rest }, text,
    valuesAvailable: Boolean(growth?.metrics.some((item) => item.current !== null && item.previous !== null))
      || rest.indicators.some((item) => item.value !== null),
  };
}
