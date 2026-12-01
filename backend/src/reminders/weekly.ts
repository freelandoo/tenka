import type { Pool } from 'pg';
import { receiptTotals } from './receipts';

interface Week { from: string; to: string; end: string }
export interface WeeklyMetric {
  key: 'receipts' | 'recurring' | 'costs_registered' | 'projects_finalized';
  label: string;
  unit: 'cents' | 'count';
  previous: number | null;
  current: number | null;
  delta: number | null;
  percent: number | null;
}
export interface WeeklySnapshot {
  date: string;
  timeZone: string;
  asOf: string;
  previousWeek: Week;
  currentWeek: Week;
  metrics: WeeklyMetric[];
}

function addDays(date: string, amount: number): string {
  const value = new Date(`${date}T12:00:00Z`);
  value.setUTCDate(value.getUTCDate() + amount);
  return value.toISOString().slice(0, 10);
}

/** As duas últimas semanas *encerradas*, de segunda a domingo. */
export function closedWeeks(referenceDate: string): { previousWeek: Week; currentWeek: Week } {
  const weekday = new Date(`${referenceDate}T12:00:00Z`).getUTCDay() || 7;
  const thisMonday = addDays(referenceDate, 1 - weekday);
  const currentFrom = addDays(thisMonday, -7);
  const previousFrom = addDays(thisMonday, -14);
  return {
    previousWeek: { from: previousFrom, to: currentFrom, end: addDays(currentFrom, -1) },
    currentWeek: { from: currentFrom, to: thisMonday, end: addDays(thisMonday, -1) },
  };
}

function metric(
  key: WeeklyMetric['key'], label: string, unit: WeeklyMetric['unit'],
  previous: number | null, current: number | null,
): WeeklyMetric {
  const delta = previous === null || current === null ? null : current - previous;
  return {
    key, label, unit, previous, current, delta,
    percent: previous === null || current === null || previous === 0
      ? null : Math.round((delta! / previous) * 1000) / 10,
  };
}

type WeeklyDb = Pick<Pool, 'query'>;
async function recurringReceipts(db: WeeklyDb, from: string, to: string, timeZone: string) {
  const { rows } = await db.query<{ total: number }>(
    `select coalesce(sum(greatest(sp.amount_cents - coalesce(sp.refunded_amount_cents,0),0)),0)::bigint as total
       from public.subscription_payments sp
      where sp.status in ('confirmed','received','legacy_paid')
        and coalesce(sp.payment_date, (sp.received_at at time zone $3)::date,
          (sp.paid_at at time zone $3)::date) >= $1::date
        and coalesce(sp.payment_date, (sp.received_at at time zone $3)::date,
          (sp.paid_at at time zone $3)::date) < $2::date`, [from, to, timeZone]);
  return Number(rows[0]!.total);
}

async function registeredCosts(db: WeeklyDb, from: string, to: string, timeZone: string) {
  const { rows } = await db.query<{ total: number }>(
    `select coalesce(sum(amount_cents),0)::bigint as total from public.costs
      where (created_at at time zone $3)::date >= $1::date
        and (created_at at time zone $3)::date < $2::date`, [from, to, timeZone]);
  return Number(rows[0]!.total);
}

async function finalizedProjects(db: WeeklyDb, from: string, to: string, timeZone: string) {
  const { rows } = await db.query<{ total: number }>(
    `select count(distinct project_id)::int as total from public.project_activity
      where action = 'projeto_finalizado'
        and (created_at at time zone $3)::date >= $1::date
        and (created_at at time zone $3)::date < $2::date`, [from, to, timeZone]);
  return Number(rows[0]!.total);
}

/** Falha de uma fonte vira indisponível, nunca um falso R$ 0. */
export async function collectWeeklySnapshot(
  db: WeeklyDb, date: string, timeZone: string, now = new Date(),
): Promise<WeeklySnapshot> {
  const { previousWeek, currentWeek } = closedWeeks(date);
  const periods = [previousWeek, currentWeek] as const;
  const settled = await Promise.allSettled(periods.flatMap((week) => [
    receiptTotals(db, week.from, week.to, timeZone).then((value) => value.total),
    recurringReceipts(db, week.from, week.to, timeZone),
    registeredCosts(db, week.from, week.to, timeZone),
    finalizedProjects(db, week.from, week.to, timeZone),
  ]));
  const value = (index: number) => settled[index]?.status === 'fulfilled'
    ? settled[index].value : null;
  return {
    date, timeZone, asOf: now.toISOString(), previousWeek, currentWeek,
    metrics: [
      metric('receipts', 'Recebimentos confirmados', 'cents', value(0), value(4)),
      metric('recurring', 'Mensalidades recebidas', 'cents', value(1), value(5)),
      metric('costs_registered', 'Custos cadastrados', 'cents', value(2), value(6)),
      metric('projects_finalized', 'Projetos finalizados', 'count', value(3), value(7)),
    ],
  };
}

const money = (cents: number) => new Intl.NumberFormat('pt-BR', {
  style: 'currency', currency: 'BRL',
}).format(cents / 100);
const percent = (value: number) => `${value > 0 ? '+' : ''}${new Intl.NumberFormat('pt-BR', {
  maximumFractionDigits: 1,
}).format(value)}%`;
const day = (date: string) => date.split('-').reverse().join('/');

/** `extraBlocks`: seções do semanal (cobranças, projetos...) entre a comparação e a apuração. */
export function renderWeeklyPreview(snapshot: WeeklySnapshot, extraBlocks: string[] = []): string {
  const { previousWeek, currentWeek } = snapshot;
  const lines = [
    '*Resumo semanal Tenka*',
    `Semana encerrada: ${day(currentWeek.from)} a ${day(currentWeek.end)}`,
    `Anterior: ${day(previousWeek.from)} a ${day(previousWeek.end)}`,
  ];
  for (const item of snapshot.metrics) {
    if (item.previous === null || item.current === null || item.delta === null) {
      lines.push(`⚠️ *${item.label}*: indisponível`);
      continue;
    }
    const icon = item.delta > 0 ? (item.key === 'costs_registered' ? '🔺' : '📈')
      : item.delta < 0 ? (item.key === 'costs_registered' ? '🔻' : '📉') : '➖';
    const format = item.unit === 'cents' ? money : (value: number) => String(value);
    const change = `${item.delta > 0 ? '+' : ''}${format(item.delta)}`;
    lines.push(`${icon} *${item.label}*: ${format(item.previous)} → ${format(item.current)} (${change}; ${item.percent === null ? 'sem base para %' : percent(item.percent)})`);
  }
  const receipts = snapshot.metrics[0]!;
  if (receipts.delta !== null) {
    lines.push(receipts.delta > 0 ? '📈 Recebimentos cresceram.'
      : receipts.delta < 0 ? '📉 Recebimentos recuaram.' : '➖ Recebimentos ficaram estáveis.');
  }
  if (extraBlocks.length) lines.push('', extraBlocks.join('\n\n'), '');
  const asOf = new Intl.DateTimeFormat('pt-BR', {
    timeZone: snapshot.timeZone, dateStyle: 'short', timeStyle: 'short',
  }).format(new Date(snapshot.asOf));
  lines.push(`Apurado em ${asOf} (${snapshot.timeZone}).`);
  return lines.join('\n');
}
