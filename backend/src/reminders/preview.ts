import type { Pool } from 'pg';
import { competencePredicate } from '../modules/costs';
import type { ReminderIndicator, ReminderSection } from './contracts';

export interface ReminderSnapshot {
  date: string;
  timeZone: string;
  asOf: string;
  indicators: ReminderIndicator[];
}

const money = (cents: number) => new Intl.NumberFormat('pt-BR', {
  style: 'currency', currency: 'BRL',
}).format(cents / 100);

export function localDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)!.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function nextMonth(date: string): string {
  const [year, month] = date.slice(0, 7).split('-').map(Number);
  return `${month === 12 ? year! + 1 : year!}-${String(month === 12 ? 1 : month! + 1).padStart(2, '0')}-01`;
}

type Values = Record<string, number | null>;
type SectionResult = { source: ReminderIndicator['source']; values: Values };

const sectionMetrics: Record<ReminderSection, { source: ReminderIndicator['source']; keys: [string, string, ReminderIndicator['unit']][] }> = {
  agenda: { source: 'dailies', keys: [
    ['planning_today', 'Em planejamento hoje', 'count'], ['execution_today', 'Em execução hoje', 'count'],
    ['overdue_planning', 'Planejamento anterior', 'count'],
  ] },
  receivables: { source: 'finance', keys: [
    ['due_today_cents', 'A receber hoje', 'cents'], ['overdue_cents', 'Vencido e pendente', 'cents'],
  ] },
  receipts: { source: 'finance', keys: [
    ['project_received_cents', 'Projetos pagos hoje', 'cents'],
    ['subscription_received_cents', 'Mensalidades pagas hoje', 'cents'],
    ['consolidated_received_cents', 'Cobranças consolidadas pagas hoje', 'cents'],
    ['store_received_cents', 'Loja confirmada hoje', 'cents'],
  ] },
  costs: { source: 'costs', keys: [
    ['costs_registered_today_cents', 'Custos cadastrados hoje', 'cents'],
    ['monthly_projected_cents', 'Custo previsto do mês', 'cents'],
  ] },
  store: { source: 'store', keys: [['orders_paid_today', 'Pedidos pagos hoje', 'count']] },
  weekly_growth: { source: 'finance', keys: [['weekly_growth_percent', 'Crescimento semanal', 'percent']] },
};

export async function collectReminderSnapshot(
  db: Pick<Pool, 'query'>, date: string, timeZone: string,
  sections: ReminderSection[], now = new Date(),
): Promise<ReminderSnapshot> {
  const asOf = now.toISOString();
  const monthStart = `${date.slice(0, 7)}-01`;
  const monthEnd = nextMonth(date);
  const loaders: Partial<Record<ReminderSection, () => Promise<SectionResult>>> = {
    agenda: async () => {
      const { rows } = await db.query<{ planning_today: number; execution_today: number; overdue_planning: number }>(
        `select
          count(*) filter (where day = $1::date and row_key = 'planejamento')::int as planning_today,
          count(*) filter (where day = $1::date and row_key = 'execucao')::int as execution_today,
          count(*) filter (where day < $1::date and row_key = 'planejamento')::int as overdue_planning
         from public.daily_tasks where day <= $1::date`, [date]);
      return { source: 'dailies', values: rows[0]! };
    },
    receivables: async () => {
      const { rows } = await db.query<{ due_today_cents: number; overdue_cents: number }>(
        `with open_items as (
           select b.due_date, b.amount_cents from public.client_billing_batches b
            where b.status in ('queued','synced','overdue')
           union all
           select pp.due_date, pp.amount_cents from public.project_payments pp
            where pp.status in ('pending','overdue') and pp.due_date is not null
              and not exists (select 1 from public.client_billing_batch_items bi
                join public.client_billing_batches b on b.id = bi.batch_id
                where bi.project_payment_id = pp.id and bi.status = 'active'
                  and b.status in ('queued','synced','overdue'))
           union all
           select sp.due_date, sp.amount_cents from public.subscription_payments sp
            where sp.status in ('pending','confirmed','overdue','dunning') and sp.due_date is not null
              and not exists (select 1 from public.client_billing_batch_items bi
                join public.client_billing_batches b on b.id = bi.batch_id
                where bi.subscription_payment_id = sp.id and bi.status = 'active'
                  and b.status in ('queued','synced','overdue'))
         ) select
           coalesce(sum(amount_cents) filter (where due_date = $1::date), 0)::bigint as due_today_cents,
           coalesce(sum(amount_cents) filter (where due_date < $1::date), 0)::bigint as overdue_cents
         from open_items`, [date]);
      return { source: 'finance', values: rows[0]! };
    },
    receipts: async () => {
      const [projects, subscriptions, consolidated, store] = await Promise.all([
        db.query<{ total: number }>(
          `select coalesce(sum(pp.amount_cents),0)::bigint as total
             from public.project_payments pp
              where pp.status = 'paid'
                and coalesce(pp.payment_date, (pp.paid_at at time zone $2)::date) = $1::date
                and not exists (select 1 from public.client_billing_batch_items bi
                  join public.client_billing_batches b on b.id = bi.batch_id
                  where bi.project_payment_id = pp.id and bi.status in ('active','paid') and b.status = 'paid')`, [date, timeZone]),
        db.query<{ total: number }>(
          `select coalesce(sum(sp.amount_cents),0)::bigint as total
             from public.subscription_payments sp
            where sp.status in ('received','legacy_paid')
              and coalesce(sp.payment_date, (sp.received_at at time zone $2)::date,
                (sp.paid_at at time zone $2)::date) = $1::date
              and not exists (select 1 from public.client_billing_batch_items bi
                join public.client_billing_batches b on b.id = bi.batch_id
                where bi.subscription_payment_id = sp.id and bi.status in ('active','paid') and b.status = 'paid')`, [date, timeZone]),
        db.query<{ total: number }>(
          `select coalesce(sum(amount_cents),0)::bigint as total
             from public.client_billing_batches
            where status = 'paid' and payment_date = $1::date`, [date]),
        db.query<{ total: number }>(
          `select coalesce(sum(p.amount_cents),0)::bigint as total
             from public.store_charge_payments p
            where p.status = 'approved' and (p.updated_at at time zone $2)::date = $1::date`, [date, timeZone]),
      ]);
      return { source: 'finance', values: {
        project_received_cents: projects.rows[0]!.total,
        subscription_received_cents: subscriptions.rows[0]!.total,
        consolidated_received_cents: consolidated.rows[0]!.total,
        store_received_cents: store.rows[0]!.total,
      } };
    },
    costs: async () => {
      const [registered, projected] = await Promise.all([
        db.query<{ total: number }>(
          `select coalesce(sum(amount_cents),0)::bigint as total from public.costs
            where (created_at at time zone $2)::date = $1::date`, [date, timeZone]),
        db.query<{ total: number }>(
          `select coalesce(sum(c.amount_cents),0)::bigint as total from public.costs c
            where c.active ${competencePredicate('$1', '$2')}`, [monthStart, monthEnd]),
      ]);
      return { source: 'costs', values: {
        costs_registered_today_cents: registered.rows[0]!.total,
        monthly_projected_cents: projected.rows[0]!.total,
      } };
    },
    store: async () => {
      const { rows } = await db.query<{ total: number }>(
        `select count(*)::int as total from public.store_orders
          where status = 'paid' and (paid_at at time zone $2)::date = $1::date`, [date, timeZone]);
      return { source: 'store', values: { orders_paid_today: rows[0]!.total } };
    },
  };
  const settled = await Promise.all(sections.map(async (section) => {
    const loader = loaders[section];
    if (!loader) return null;
    try { return await loader(); } catch { return null; }
  }));
  const indicators = sections.flatMap((section, index) => sectionMetrics[section].keys.map(([key, label, unit]) => ({
    key, label, unit, source: sectionMetrics[section].source,
    value: settled[index]?.values[key] ?? null, asOf,
  })));
  return { date, timeZone, asOf, indicators };
}

export function renderReminderPreview(snapshot: ReminderSnapshot): string {
  const header = `*Resumo Tenka · ${snapshot.date.split('-').reverse().join('/')}*`;
  const sections: string[] = [];
  for (const [title, keys] of [
    ['🗓️ Agenda', ['planning_today', 'execution_today', 'overdue_planning']],
    ['💰 A receber', ['due_today_cents', 'overdue_cents']],
    ['✅ Recebimentos', ['project_received_cents', 'subscription_received_cents', 'consolidated_received_cents', 'store_received_cents']],
    ['💸 Custos', ['costs_registered_today_cents', 'monthly_projected_cents']],
    ['🛒 Vitrine', ['orders_paid_today']],
    ['📈 Semana', ['weekly_growth_percent']],
  ] as const) {
    const items = snapshot.indicators.filter((indicator) => (keys as readonly string[]).includes(indicator.key));
    if (!items.length) continue;
    sections.push(`${title}\n${items.map((item) => `• ${item.label}: ${item.value === null
      ? 'indisponível' : item.unit === 'cents' ? money(item.value) : item.unit === 'percent'
        ? `${item.value}%` : item.value}`).join('\n')}`);
  }
  return [header, ...sections].join('\n\n');
}
