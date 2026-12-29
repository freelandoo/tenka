/** Consulta de fatos financeiros. Cada linha conserva o ID da obrigação ou do
 * pagamento da Loja; esta rota nunca materializa uma segunda cobrança. */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adminOnly } from '../auth/middleware';
import { getPool } from '../db/pool';
import { EXTERNAL_COUNTED_CENTS, receiptTotals } from '../finance/receipts';

const filtersSchema = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  client: z.string().trim().max(80).optional(),
  origin: z.enum(['project', 'subscription', 'store', 'consolidated', 'asaas_direct']).optional(),
  status: z.enum(['paid', 'pending', 'overdue', 'refunded', 'unreconciled', 'other', 'receivable']).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
});

export const FINANCE_FACTS = `with facts as (
  select 'project:' || pp.id::text as id, 'project'::text as origin,
         pp.project_id, p.client_id, coalesce(c.name, p.client_name) as client_name,
         p.name as context_name, coalesce(nullif(pp.description, ''), pp.name) as description,
         pp.amount_cents,
         greatest(0::bigint, pp.amount_cents - coalesce(pp.refunded_amount_cents, 0)) as net_cents,
         pp.due_date,
         case when pp.status in ('paid', 'refunded', 'chargeback', 'refund_requested') then
           coalesce(pp.payment_date::timestamp at time zone 'America/Sao_Paulo',
                    pp.paid_at, pp.provider_event_at, pp.updated_at)
           else null end as paid_at,
         case when pp.status = 'paid' then 'paid'
              when pp.status in ('refunded', 'chargeback', 'refund_requested') then 'refunded'
              when pp.status = 'overdue' then 'overdue'
              when pp.status in ('pending', 'awaiting_risk_analysis') then 'pending'
              else 'other' end as status,
         case when pp.mp_payment_id is not null or pp.provider_status = 'MP_CLIENT_LINK' then 'mercadopago'
              when pp.asaas_payment_id is not null then 'asaas'
              else null end as provider,
         case when pp.mp_payment_id is not null or pp.asaas_payment_id is not null or pp.provider_status = 'MP_CLIENT_LINK'
              then nullif(pp.billing_type, 'UNDEFINED') else null end as method, p.archived_at,
         pp.mp_payment_id as provider_payment_id
    from public.project_payments pp
    join public.projects p on p.id = pp.project_id
    left join public.clients c on c.id = p.client_id
   where pp.status <> 'draft'
     and not exists (select 1 from public.client_billing_batch_items bi
       join public.client_billing_batches b on b.id = bi.batch_id
       where bi.project_payment_id = pp.id and bi.status in ('active','paid') and b.status = 'paid')
  union all
  select 'subscription:' || sp.id::text, 'subscription', sp.project_id, p.client_id,
         coalesce(c.name, p.client_name), p.name,
         coalesce(nullif(cs.description, ''), nullif(cs.name, ''),
                  nullif(ps.service_name, ''), 'Mensalidade'),
         sp.amount_cents,
         greatest(0::bigint, sp.amount_cents - coalesce(sp.refunded_amount_cents, 0)),
         sp.due_date,
         case when sp.status in ('confirmed', 'received', 'legacy_paid', 'refunded', 'chargeback', 'refund_requested') then
           coalesce(sp.client_payment_date::timestamp at time zone 'America/Sao_Paulo',
                    sp.payment_date::timestamp at time zone 'America/Sao_Paulo',
                    sp.received_at, sp.paid_at, sp.provider_event_at, sp.updated_at)
           else null end,
         case when sp.status in ('confirmed', 'received', 'legacy_paid') then 'paid'
              when sp.status in ('refunded', 'chargeback', 'refund_requested') then 'refunded'
              when sp.status = 'overdue' then 'overdue'
              when sp.status in ('pending', 'awaiting_risk_analysis', 'dunning') then 'pending'
              else 'other' end,
         case when sp.source in ('asaas', 'mercadopago') then sp.source else null end,
         case when sp.source = 'manual' then null
              else nullif(sp.billing_type, 'UNDEFINED') end,
         p.archived_at, sp.mp_payment_id
    from public.subscription_payments sp
    join public.projects p on p.id = sp.project_id
    left join public.clients c on c.id = p.client_id
    left join public.project_subscriptions ps on ps.id = sp.subscription_id
    left join public.client_services cs on cs.id = sp.client_service_id
   where not exists (select 1 from public.client_billing_batch_items bi
     join public.client_billing_batches b on b.id = bi.batch_id
     where bi.subscription_payment_id = sp.id and bi.status in ('active','paid') and b.status = 'paid')
  union all
  select 'batch:' || b.id::text, 'consolidated', null::uuid, b.client_id,
         c.name, 'Cobrança consolidada', 'Mensalidades e serviços', b.amount_cents,
         greatest(0::bigint, b.amount_cents - coalesce(b.refunded_amount_cents, 0)),
         b.due_date, b.payment_date::timestamp at time zone 'America/Sao_Paulo',
         'paid', 'asaas', nullif(b.billing_type, 'UNDEFINED'), null::timestamptz, null::text
    from public.client_billing_batches b
    join public.clients c on c.id = b.client_id
   where b.status = 'paid'
  union all
  select 'store:' || scp.id::text, 'store', sc.project_id,
         coalesce(o.client_id, p.client_id, buyer.id),
         coalesce(c.name, buyer.name, o.customer_name), coalesce(p.name, 'Pedido da Loja'),
         sc.description, scp.amount_cents,
         case when scp.status = 'approved' then greatest(scp.amount_cents - scp.refunded_amount_cents, 0) else 0::bigint end,
         null::date,
         coalesce(scp.approved_at, scp.updated_at),
         case when scp.status = 'approved' then 'paid' else 'refunded' end,
         'mercadopago',
         case when scp.payment_type_id = 'bank_transfer' then 'PIX'
              when scp.payment_type_id = 'credit_card' then 'CREDIT_CARD'
              when scp.payment_type_id = 'debit_card' then 'DEBIT_CARD'
              else null end,
         p.archived_at, scp.provider_payment_id
    from public.store_charge_payments scp
    join public.store_charges sc on sc.id = scp.charge_id
    join public.store_orders o on o.id = sc.order_id
    left join public.clients c on c.id = o.client_id
    left join public.projects p on p.id = sc.project_id
    left join public.clients buyer on lower(buyer.email) = lower(o.customer_email)
      and buyer.archived_at is null
   where scp.status in ('approved', 'refunded', 'charged_back')
     and not exists (select 1 from public.project_payments pp
                      where pp.mp_payment_id = scp.provider_payment_id)
     and not exists (select 1 from public.subscription_payments sp
                      where sp.mp_payment_id = scp.provider_payment_id)
  union all
  select 'asaas:' || e.asaas_payment_id, 'asaas_direct', e.project_id, e.client_id,
         coalesce(c.name, nullif(e.payer_name, ''), 'Pagador não identificado'),
         coalesce(p.name, case e.kind when 'pix_direct' then 'Pix recebido direto'
           when 'manual_charge' then 'Cobrança criada no Asaas' else 'Assinatura criada no Asaas' end),
         coalesce(nullif(e.description, ''), 'Sem descrição'), e.value_cents,
         case when e.resolution = 'linked' and e.provider_status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH')
              then ${EXTERNAL_COUNTED_CENTS} else 0::bigint end,
         e.due_date,
         case when e.provider_status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH','REFUNDED') then
           coalesce(e.payment_date::timestamp at time zone 'America/Sao_Paulo', e.last_event_at) end,
         case when e.provider_status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH') and e.resolution = 'pending' then 'unreconciled'
              when e.provider_status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH') then 'paid'
              when e.provider_status = 'REFUNDED' then 'refunded'
              when e.provider_status = 'OVERDUE' then 'overdue'
              when e.provider_status = 'PENDING' then 'pending' else 'other' end,
         'asaas', nullif(e.billing_type, 'UNDEFINED'), p.archived_at, null::text
    from public.asaas_external_payments e
    left join public.clients c on c.id = e.client_id
    left join public.projects p on p.id = e.project_id
   where e.provider_status <> 'DELETED'
)`;

const MONTH = `date_trunc('month', $1::date)`;
const NEXT_MONTH = `${MONTH} + interval '1 month'`;

export async function financeLedgerRoutes(app: FastifyInstance): Promise<void> {
  app.get('/admin/finance/ledger', adminOnly, async (req, reply) => {
    const parsed = filtersSchema.safeParse(req.query);
    if (!parsed.success) return reply.code(400).send({ error: 'filtros-invalidos' });
    const { month, client, origin, status, page } = parsed.data;
    const nowParts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit',
    }).formatToParts(new Date());
    const selectedMonth = month ?? `${nowParts.find((part) => part.type === 'year')!.value}-${nowParts.find((part) => part.type === 'month')!.value}`;
    const values = [`${selectedMonth}-01`, client || null, origin || null, status || null];
    const filtered = `from facts f where
      (case when f.status in ('paid', 'refunded', 'unreconciled') then timezone('America/Sao_Paulo', f.paid_at)::date else f.due_date end)
        >= ${MONTH} and
      (case when f.status in ('paid', 'refunded', 'unreconciled') then timezone('America/Sao_Paulo', f.paid_at)::date else f.due_date end)
        < ${NEXT_MONTH}
      and ($2::text is null or f.client_name ilike '%' || $2 || '%')
      and ($3::text is null or f.origin = $3)
      and ($4::text is null or f.status = $4
           or ($4 = 'receivable' and f.status in ('pending', 'overdue')))`;
    const end = new Date(`${selectedMonth}-01T12:00:00Z`);
    end.setUTCMonth(end.getUTCMonth() + 1);
    const [count, rows, totals, costs, receipts] = await Promise.all([
      getPool().query<{ total: number }>(`${FINANCE_FACTS} select count(*)::int as total ${filtered}`, values),
      getPool().query(`${FINANCE_FACTS} select f.* ${filtered}
        order by coalesce(timezone('America/Sao_Paulo', f.paid_at)::date, f.due_date) desc, f.id desc
        limit 50 offset $5`, [...values, (page - 1) * 50]),
      getPool().query<{ planned_cents: number; receivable_cents: number;
        received_cents: number; store_received_cents: number }>(`${FINANCE_FACTS}
        select coalesce(sum(amount_cents) filter (where origin not in ('store', 'asaas_direct') and due_date >= ${MONTH}
          and due_date < ${NEXT_MONTH} and status not in ('other', 'refunded')), 0)::bigint as planned_cents,
          coalesce(sum(amount_cents) filter (where origin not in ('store', 'asaas_direct') and due_date >= ${MONTH}
          and due_date < ${NEXT_MONTH} and status in ('pending', 'overdue')), 0)::bigint as receivable_cents,
          coalesce(sum(net_cents) filter (where status = 'paid' and
          timezone('America/Sao_Paulo', paid_at)::date >= ${MONTH}
          and timezone('America/Sao_Paulo', paid_at)::date < ${NEXT_MONTH}), 0)::bigint as received_cents,
          coalesce(sum(net_cents) filter (where origin = 'store' and status = 'paid'
          and timezone('America/Sao_Paulo', paid_at)::date >= ${MONTH}
          and timezone('America/Sao_Paulo', paid_at)::date < ${NEXT_MONTH}), 0)::bigint as store_received_cents
          from facts`, [values[0]]),
      getPool().query<{ cost_cents: number }>(`select coalesce(sum(c.amount_cents), 0)::bigint as cost_cents
        from public.costs c where c.active and c.incurred_on < ${NEXT_MONTH}
          and (c.ends_on is null or c.ends_on > ${MONTH})
          and (c.kind = 'unico' and c.incurred_on >= ${MONTH}
            or c.kind <> 'unico' and mod(
              (extract(year from age(${MONTH}, date_trunc('month', c.incurred_on)))::int * 12
               + extract(month from age(${MONTH}, date_trunc('month', c.incurred_on)))::int),
              case c.kind when 'mensal' then 1 when 'trimestral' then 3
                when 'semestral' then 6 else 12 end) = 0
              and not exists (select 1 from public.cost_occurrence_exceptions e
                where e.cost_id = c.id and e.competence = ${MONTH}))`, [values[0]]),
      receiptTotals(getPool(), values[0]!, end.toISOString().slice(0, 10), 'America/Sao_Paulo'),
    ]);
    return { month: selectedMonth, rows: rows.rows, total: count.rows[0]?.total ?? 0,
      page, pageSize: 50, summary: { ...totals.rows[0], ...costs.rows[0],
        received_cents: receipts.total, store_received_cents: receipts.store,
        unreconciled_cents: receipts.unreconciled } };
  });
}
