import type { Pool } from 'pg';

/** Parte de um pagamento externo que conta como receita própria (linhas avulsas). */
export const EXTERNAL_COUNTED_CENTS = `greatest(e.value_cents - coalesce((select sum(a.amount_cents)
  from public.external_payment_allocations a
  where a.asaas_payment_id = e.asaas_payment_id and a.kind <> 'other'), 0), 0)`;

export interface ReceiptTotals {
  projects: number;
  subscriptions: number;
  consolidated: number;
  store: number;
  external: number;
  total: number;
  /** Recebido fora da Tenka ainda sem conciliação; não entra no total. */
  unreconciled: number;
}

/**
 * Dinheiro confirmado em um intervalo de datas civis [from, to). Itens de
 * cobrança consolidada não somam duas vezes; estornos concluídos reduzem o
 * valor ainda recebido. O mesmo recorte alimenta o diário e o semanal.
 */
export async function receiptTotals(
  db: Pick<Pool, 'query'>, from: string, to: string, timeZone: string,
): Promise<ReceiptTotals> {
  const [projects, subscriptions, consolidated, store, external] = await Promise.all([
    db.query<{ total: number }>(
      `select coalesce(sum(greatest(pp.amount_cents - coalesce(pp.refunded_amount_cents, 0), 0)),0)::bigint as total
         from public.project_payments pp
        where pp.status = 'paid'
          and coalesce(pp.payment_date, (pp.paid_at at time zone $3)::date) >= $1::date
          and coalesce(pp.payment_date, (pp.paid_at at time zone $3)::date) < $2::date
          and not exists (select 1 from public.client_billing_batch_items bi
            join public.client_billing_batches b on b.id = bi.batch_id
            where bi.project_payment_id = pp.id and bi.status in ('active','paid') and b.status = 'paid')`,
      [from, to, timeZone]),
    db.query<{ total: number }>(
      `select coalesce(sum(greatest(sp.amount_cents - coalesce(sp.refunded_amount_cents, 0), 0)),0)::bigint as total
         from public.subscription_payments sp
        where sp.status in ('confirmed','received','legacy_paid')
          and coalesce(sp.payment_date, (sp.received_at at time zone $3)::date,
            (sp.paid_at at time zone $3)::date) >= $1::date
          and coalesce(sp.payment_date, (sp.received_at at time zone $3)::date,
            (sp.paid_at at time zone $3)::date) < $2::date
          and not exists (select 1 from public.client_billing_batch_items bi
            join public.client_billing_batches b on b.id = bi.batch_id
            where bi.subscription_payment_id = sp.id and bi.status in ('active','paid') and b.status = 'paid')`,
      [from, to, timeZone]),
    db.query<{ total: number }>(
      `select coalesce(sum(greatest(amount_cents - coalesce(refunded_amount_cents, 0), 0)),0)::bigint as total
         from public.client_billing_batches
        where status = 'paid' and payment_date >= $1::date and payment_date < $2::date`,
      [from, to]),
    db.query<{ total: number }>(
      `select coalesce(sum(greatest(p.amount_cents - p.refunded_amount_cents, 0)),0)::bigint as total
         from public.store_charge_payments p
        where p.status = 'approved'
          and (coalesce(p.approved_at, p.updated_at) at time zone $3)::date >= $1::date
          and (coalesce(p.approved_at, p.updated_at) at time zone $3)::date < $2::date
          and not exists (select 1 from public.project_payments pp where pp.mp_payment_id = p.provider_payment_id)
          and not exists (select 1 from public.subscription_payments sp where sp.mp_payment_id = p.provider_payment_id)`,
      [from, to, timeZone]),
    // Pagamento recebido fora da Tenka conta uma vez: depois de conciliado,
    // só a parte avulsa; o resto já conta pelo registro que ele comprovou.
    // Enquanto não é conciliado fica em "a conciliar", fora do total.
    db.query<{ total: number; unreconciled: number }>(
      `select coalesce(sum(${EXTERNAL_COUNTED_CENTS}) filter (where e.resolution = 'linked'),0)::bigint as total,
              coalesce(sum(e.value_cents) filter (where e.resolution = 'pending'),0)::bigint as unreconciled
         from public.asaas_external_payments e
        where e.provider_status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH')
          and e.payment_date >= $1::date and e.payment_date < $2::date`,
      [from, to]),
  ]);
  const values = {
    projects: Number(projects.rows[0]!.total),
    subscriptions: Number(subscriptions.rows[0]!.total),
    consolidated: Number(consolidated.rows[0]!.total),
    store: Number(store.rows[0]!.total),
    external: Number(external.rows[0]!.total),
  };
  return { ...values, total: Object.values(values).reduce((sum, value) => sum + value, 0),
    unreconciled: Number(external.rows[0]!.unreconciled) };
}
