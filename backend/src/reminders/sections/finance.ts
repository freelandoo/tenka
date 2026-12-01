import { competencePredicate } from '../../modules/costs';
import { receiptTotals } from '../receipts';
import { addDays, moneyShort, pick } from './format';
import type { SectionModule } from './types';

const nextMonth = (date: string) => {
  const [year, month] = date.slice(0, 7).split('-').map(Number);
  return `${month === 12 ? year! + 1 : year!}-${String(month === 12 ? 1 : month! + 1).padStart(2, '0')}-01`;
};

/** Cobranças em aberto fora de lote ativo, mais os itens dos lotes, por tipo. */
const OPEN_ITEMS = `with open_items as (
     select b.due_date, bi.amount_cents, bi.kind from public.client_billing_batches b
       join public.client_billing_batch_items bi on bi.batch_id = b.id and bi.status = 'active'
      where b.status in ('queued','synced','overdue')
     union all
     select pp.due_date, pp.amount_cents, 'project_payment' from public.project_payments pp
      where pp.status in ('pending','overdue') and pp.due_date is not null
        and not exists (select 1 from public.client_billing_batch_items bi
          join public.client_billing_batches b on b.id = bi.batch_id
          where bi.project_payment_id = pp.id and bi.status = 'active'
            and b.status in ('queued','synced','overdue'))
     union all
     select sp.due_date, sp.amount_cents, 'subscription' from public.subscription_payments sp
      where sp.status in ('pending','overdue','dunning') and sp.due_date is not null
        and not exists (select 1 from public.client_billing_batch_items bi
          join public.client_billing_batches b on b.id = bi.batch_id
          where bi.subscription_payment_id = sp.id and bi.status = 'active'
            and b.status in ('queued','synced','overdue'))
   )`;

export const receivables: SectionModule = {
  key: 'receivables', title: '💰 A receber', source: 'finance',
  daily: {
    metrics: [
      ['due_today_cents', 'A receber hoje', 'cents'],
      ['due_today_project_cents', 'Hoje · projetos', 'cents'],
      ['due_today_subscription_cents', 'Hoje · mensalidades e serviços', 'cents'],
      ['overdue_cents', 'Vencido e pendente', 'cents'],
      ['overdue_project_cents', 'Vencido · projetos', 'cents'],
      ['overdue_subscription_cents', 'Vencido · mensalidades e serviços', 'cents'],
    ],
    async load({ db, date }) {
      const { rows } = await db.query<Record<string, number>>(
        `${OPEN_ITEMS} select
           coalesce(sum(amount_cents) filter (where due_date = $1::date), 0)::bigint as due_today_cents,
           coalesce(sum(amount_cents) filter (where due_date = $1::date and kind = 'project_payment'), 0)::bigint as due_today_project_cents,
           coalesce(sum(amount_cents) filter (where due_date = $1::date and kind = 'subscription'), 0)::bigint as due_today_subscription_cents,
           coalesce(sum(amount_cents) filter (where due_date < $1::date), 0)::bigint as overdue_cents,
           coalesce(sum(amount_cents) filter (where due_date < $1::date and kind = 'project_payment'), 0)::bigint as overdue_project_cents,
           coalesce(sum(amount_cents) filter (where due_date < $1::date and kind = 'subscription'), 0)::bigint as overdue_subscription_cents
         from open_items`, [date]);
      return { values: rows[0]! };
    },
    compact(items) {
      const overdue = pick(items, 'overdue_cents');
      const today = pick(items, 'due_today_cents');
      if (overdue === null || today === null) return ['💰 A receber: indisponível'];
      return [`💰 A receber: ${moneyShort(overdue)} em atraso${today ? ` · ${moneyShort(today)} vence hoje` : ''}`];
    },
  },
};

/** Divisor para levar o valor de uma frequência para valor por mês. */
const PER_MONTH = (column: string) => `(case coalesce(${column}, 'monthly') when 'quarterly' then 3
  when 'semiannual' then 6 when 'annual' then 12 else 1 end)`;

/** Recorrência atual: mensalidades e serviços ativos, convertidos para valor por mês. */
const recurringPart: SectionModule['daily'] = {
  metrics: [
    ['recurring_mrr_cents', 'Recorrência mensal (mensalidades + serviços)', 'cents'],
    ['recurring_clients', 'Clientes com recorrência', 'count'],
  ],
  async load({ db }) {
    const { rows } = await db.query<Record<string, number>>(
      `select coalesce(round(sum(monthly)), 0)::bigint as recurring_mrr_cents,
              count(distinct client_id)::int as recurring_clients
         from (select p.client_id, ps.amount_cents::numeric / ${PER_MONTH('ps.frequency')} as monthly
                 from public.project_subscriptions ps join public.projects p on p.id = ps.project_id
                where ps.status = 'active' and ps.amount_cents > 0 and p.archived_at is null
               union all
               select p.client_id, cs.amount_cents::numeric / ${PER_MONTH('cs.frequency')}
                 from public.client_services cs join public.projects p on p.id = cs.project_id
                where cs.status = 'active' and cs.frequency <> 'once' and cs.amount_cents > 0
                  and p.archived_at is null) r`);
    return { values: rows[0]! };
  },
  compact(items) {
    const mrr = pick(items, 'recurring_mrr_cents');
    if (mrr === null) return ['🔁 Recorrência: indisponível'];
    return [`🔁 Recorrência: ${moneyShort(mrr)}/mês (${pick(items, 'recurring_clients')} clientes)`];
  },
};
export const recurring: SectionModule = {
  key: 'recurring', title: '🔁 Recorrência atual', source: 'finance', daily: recurringPart, weekly: recurringPart,
};

export const receipts: SectionModule = {
  key: 'receipts', title: '✅ Recebimentos', source: 'finance',
  daily: {
    metrics: [
      ['project_received_cents', 'Projetos pagos hoje', 'cents'],
      ['subscription_received_cents', 'Mensalidades pagas hoje', 'cents'],
      ['consolidated_received_cents', 'Cobranças consolidadas pagas hoje', 'cents'],
      ['store_received_cents', 'Loja confirmada hoje', 'cents'],
    ],
    async load({ db, date, timeZone }) {
      const totals = await receiptTotals(db, date, addDays(date, 1), timeZone);
      return { values: {
        project_received_cents: totals.projects, subscription_received_cents: totals.subscriptions,
        consolidated_received_cents: totals.consolidated, store_received_cents: totals.store,
      } };
    },
  },
};

export const costs: SectionModule = {
  key: 'costs', title: '💸 Custos', source: 'costs',
  daily: {
    metrics: [
      ['costs_registered_today_cents', 'Custos cadastrados hoje', 'cents'],
      ['monthly_projected_cents', 'Custo previsto do mês', 'cents'],
    ],
    async load({ db, date, timeZone }) {
      const [registered, projected] = await Promise.all([
        db.query<{ total: number }>(
          `select coalesce(sum(amount_cents),0)::bigint as total from public.costs
            where (created_at at time zone $2)::date = $1::date`, [date, timeZone]),
        db.query<{ total: number }>(
          `select coalesce(sum(c.amount_cents),0)::bigint as total from public.costs c
            where c.active ${competencePredicate('$1', '$2')}`, [`${date.slice(0, 7)}-01`, nextMonth(date)]),
      ]);
      return { values: {
        costs_registered_today_cents: registered.rows[0]!.total, monthly_projected_cents: projected.rows[0]!.total,
      } };
    },
  },
};

export const store: SectionModule = {
  key: 'store', title: '🛒 Vitrine', source: 'store',
  daily: {
    metrics: [['orders_paid_today', 'Pedidos pagos hoje', 'count']],
    async load({ db, date, timeZone }) {
      const { rows } = await db.query<{ total: number }>(
        `select count(*)::int as total from public.store_orders
          where status = 'paid' and (paid_at at time zone $2)::date = $1::date`, [date, timeZone]);
      return { values: { orders_paid_today: rows[0]!.total } };
    },
  },
};
