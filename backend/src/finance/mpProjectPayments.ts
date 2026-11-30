import { getPool, withActor } from '../db/pool';
import { reaisToCents, type MpPayment, type MercadoPagoApi } from '../payments/mercadopago';

const REFERENCE = /^finance-project:([0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i;

export async function applyMpProjectPayment(payment: MpPayment): Promise<
  { ok: true; detail: string } | { ignored: true; reason: string }
> {
  const linkId = REFERENCE.exec(payment.external_reference ?? '')?.[1];
  if (!linkId) return { ignored: true, reason: 'nao-e-do-financeiro' };
  const amountCents = reaisToCents(payment.transaction_amount);
  const paymentId = String(payment.id);
  const status = String(payment.status ?? '').toLowerCase();
  const approvedAt = payment.date_approved && !Number.isNaN(Date.parse(payment.date_approved))
    ? new Date(payment.date_approved).toISOString() : null;
  return withActor(null, async (client) => {
    const found = await client.query<{
      project_payment_id: string; method: string | null; amount_cents: number;
      status: string; mp_payment_id: string | null;
    }>(`select pp.id as project_payment_id, l.method, pp.amount_cents,
               pp.status, pp.mp_payment_id
          from public.finance_project_payment_links l
          join public.project_payments pp on pp.id = l.project_payment_id
         where l.id = $1 for update of l, pp`, [linkId]);
    const row = found.rows[0];
    if (!row || row.method !== 'card') return { ignored: true, reason: 'link-nao-encontrado' };
    if (row.mp_payment_id && row.mp_payment_id !== paymentId) {
      await client.query(
        `update public.project_payments set sync_error =
          'Outra tentativa do Mercado Pago exige revisão antes da baixa.' where id = $1`,
        [row.project_payment_id]);
      return { ignored: true, reason: 'outro-pagamento-ja-vinculado' };
    }
    if (status === 'approved') {
      if (amountCents + 1 < Number(row.amount_cents)) {
        await client.query(
          `update public.project_payments set sync_error =
            'Valor recebido no Mercado Pago é menor que o valor da cobrança.' where id = $1`,
          [row.project_payment_id]);
        return { ignored: true, reason: 'valor-divergente' };
      }
      if (row.status === 'paid') {
        if (row.mp_payment_id === paymentId) return { ok: true, detail: 'pagamento-ja-confirmado' };
        await client.query(
          `update public.project_payments set sync_error =
            'Pagamento Mercado Pago aprovado após outra baixa; revisão para evitar dupla receita.'
            where id = $1`, [row.project_payment_id]);
        return { ignored: true, reason: 'baixa-anterior-exige-revisao' };
      }
      if (!['pending', 'overdue'].includes(row.status)) return { ignored: true, reason: 'pagamento-indisponivel' };
      await client.query(
        `update public.project_payments
            set status = 'paid', mp_payment_id = $2, billing_type = 'CREDIT_CARD',
                provider_status = 'APPROVED', sync_status = 'synced', sync_error = null,
                paid_at = coalesce($3::timestamptz, now()),
                payment_date = timezone('America/Sao_Paulo', coalesce($3::timestamptz, now()))::date,
                provider_event_at = now(), net_amount_cents = $4
          where id = $1`, [row.project_payment_id, paymentId, approvedAt, amountCents]);
      return { ok: true, detail: 'pagamento-confirmado' };
    }
    if (status === 'refunded' || status === 'charged_back') {
      if (row.mp_payment_id !== paymentId || row.status !== 'paid') {
        return { ignored: true, reason: 'estorno-sem-pagamento-vinculado' };
      }
      const refundedCents = payment.transaction_amount_refunded == null
        ? amountCents : Math.min(amountCents, Math.max(0, reaisToCents(payment.transaction_amount_refunded)));
      if (refundedCents + 1 < amountCents) {
        await client.query(
          `update public.project_payments set refunded_amount_cents = $2,
                  net_amount_cents = greatest(0::bigint, $3::bigint - $2::bigint),
                  sync_error = 'Estorno parcial no Mercado Pago exige revisão financeira.',
                  provider_event_at = now() where id = $1`,
          [row.project_payment_id, refundedCents, amountCents]);
        return { ok: true, detail: 'estorno-parcial-em-revisao' };
      }
      await client.query(
        `update public.project_payments
            set status = $2, provider_status = $3, provider_event_at = now(),
                refunded_amount_cents = $4, net_amount_cents = 0
          where id = $1`, [row.project_payment_id,
          status === 'refunded' ? 'refunded' : 'chargeback', status.toUpperCase(), amountCents]);
      return { ok: true, detail: 'pagamento-estornado' };
    }
    if (!['pending', 'overdue'].includes(row.status)) return { ignored: true, reason: 'pagamento-ja-resolvido' };
    await client.query(
      `update public.project_payments set provider_status = $2, provider_event_at = now()
        where id = $1`, [row.project_payment_id, status.toUpperCase()]);
    return { ignored: true, reason: `status-${status}` };
  });
}

export async function reconcileMpProjectPayments(mp: Pick<MercadoPagoApi,
  'getPayment' | 'findPaymentByExternalReference'>): Promise<{ checked: number; changed: number }> {
  const links = await getPool().query<{ id: string; mp_payment_id: string | null }>(
    `select l.id, pp.mp_payment_id
       from public.finance_project_payment_links l
       join public.project_payments pp on pp.id = l.project_payment_id
      where l.method = 'card' and l.revoked_at is null
        and (pp.status in ('pending','overdue') or (pp.status = 'paid' and pp.paid_at > now() - interval '90 days'))
      order by l.created_at limit 100`);
  let changed = 0;
  for (const link of links.rows) {
    try {
      const payment = link.mp_payment_id
        ? await mp.getPayment(link.mp_payment_id)
        : await mp.findPaymentByExternalReference(`finance-project:${link.id}`);
      if (!payment) continue;
      const result = await applyMpProjectPayment(payment);
      if ('ok' in result) changed++;
    } catch {
      // Uma falha de rede não deve interromper os outros links; o próximo ciclo tenta novamente.
    }
  }
  return { checked: links.rows.length, changed };
}
