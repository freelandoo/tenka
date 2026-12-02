import { getPool, withActor } from '../../db/pool';
import { reaisToCents, type MercadoPagoApi, type MpPayment } from '../../payments/mercadopago';
import { monthAvailable, stageAvailable } from './availability';
import { logEvent } from './lifecycle';

const REFERENCE = /^finance-client-link:([0-9a-f-]{36})$/i;

/**
 * Pagamento do Mercado Pago de um link de cobrança: um pagamento cobre todos
 * os itens. O id do pagamento fica no link (cada etapa só guarda um id do MP),
 * e cada item é quitado com a data da aprovação. Divergência vira revisão.
 */
export async function applyMpClientLinkPayment(payment: MpPayment): Promise<
  { ok: true; detail: string } | { ignored: true; reason: string }
> {
  const linkId = REFERENCE.exec(payment.external_reference ?? '')?.[1];
  if (!linkId) return { ignored: true, reason: 'nao-e-link-do-cliente' };
  const paymentId = String(payment.id);
  const status = String(payment.status ?? '').toLowerCase();
  const amountCents = reaisToCents(payment.transaction_amount);
  const approvedAt = payment.date_approved && !Number.isNaN(Date.parse(payment.date_approved))
    ? new Date(payment.date_approved).toISOString() : new Date().toISOString();
  return withActor(null, async (db) => {
    const found = await db.query<{ method: string | null; status: string; total_cents: number; mp_payment_id: string | null }>(
      'select method, status, total_cents, mp_payment_id from public.finance_client_links where id = $1 for update', [linkId]);
    const link = found.rows[0];
    if (!link) return { ignored: true, reason: 'link-nao-encontrado' };
    // Cliente voltou do cartão para outra forma e ainda pagou pelo checkout antigo:
    // o dinheiro entrou, então vai para revisão (nunca ignorado em silêncio, nunca baixa em dobro).
    if (link.method !== 'card') {
      if (status === 'approved') await logEvent(db, linkId, 'review', { reason: 'cartao-apos-troca', paymentId, amountCents });
      return { ignored: true, reason: 'metodo-trocado' };
    }
    if (link.mp_payment_id === paymentId && status === 'approved') return { ok: true, detail: 'pagamento-ja-confirmado' };
    if (link.mp_payment_id && link.mp_payment_id !== paymentId) {
      await logEvent(db, linkId, 'review', { reason: 'outro-pagamento-mp', paymentId });
      return { ignored: true, reason: 'outro-pagamento-ja-vinculado' };
    }
    if (status === 'refunded' || status === 'charged_back') {
      await logEvent(db, linkId, 'review', { reason: status, paymentId });
      return { ok: true, detail: 'estorno-em-revisao' };
    }
    if (status !== 'approved') {
      await logEvent(db, linkId, 'card_status', { status, paymentId });
      return { ignored: true, reason: `status-${status}` };
    }
    // Link revogado: os itens podem estar em outra cobrança. Dinheiro recebido vai para revisão, sem baixa.
    if (link.status !== 'open') {
      await logEvent(db, linkId, 'review', { reason: 'pagamento-em-link-encerrado', paymentId, amountCents });
      return { ignored: true, reason: 'link-encerrado' };
    }
    // Juros do parcelamento são do cliente: o valor aprovado pode passar do total, nunca ficar abaixo.
    if (amountCents + 1 < Number(link.total_cents)) {
      await logEvent(db, linkId, 'review', { reason: 'valor-menor', paymentId, amountCents });
      return { ignored: true, reason: 'valor-divergente' };
    }
    // Todos os itens precisam estar livres; senão nada é baixado (evita receita em dobro).
    const blocked = await db.query(
      `select 1 from public.finance_client_link_items i
         left join public.project_payments pp on pp.id = i.project_payment_id
         left join public.subscription_payments sp on sp.id = i.subscription_payment_id
        where i.link_id = $1 and not coalesce(case when i.project_payment_id is not null
          then ${stageAvailable('$1', 'null')} else ${monthAvailable('$1', 'null')} end, false) limit 1`, [linkId]);
    if (blocked.rows[0]) {
      await logEvent(db, linkId, 'review', { reason: 'itens-ja-cobrados-por-outro-caminho', paymentId, amountCents });
      return { ignored: true, reason: 'itens-indisponiveis' };
    }
    await db.query(
      `update public.project_payments pp set status = 'paid', billing_type = 'CREDIT_CARD',
          provider_status = 'MP_CLIENT_LINK', sync_status = 'synced', sync_error = null,
          paid_at = $2::timestamptz, payment_date = timezone('America/Sao_Paulo', $2::timestamptz)::date,
          provider_event_at = now()
        from public.finance_client_link_items i
       where i.link_id = $1 and i.project_payment_id = pp.id and pp.status in ('pending','overdue')`, [linkId, approvedAt]);
    await db.query(
      `update public.subscription_payments sp set status = 'received', source = 'mercadopago', billing_type = 'CREDIT_CARD',
          paid_at = $2::timestamptz, received_at = $2::timestamptz,
          payment_date = timezone('America/Sao_Paulo', $2::timestamptz)::date,
          client_payment_date = timezone('America/Sao_Paulo', $2::timestamptz)::date, updated_at = now()
        from public.finance_client_link_items i
       where i.link_id = $1 and i.subscription_payment_id = sp.id and sp.status in ('pending','overdue')`, [linkId, approvedAt]);
    await db.query(`update public.finance_client_links set mp_payment_id = $2, status = 'paid', paid_at = $3::timestamptz,
        checkout_state = 'ready' where id = $1`, [linkId, paymentId, approvedAt]);
    await logEvent(db, linkId, 'paid', { method: 'card', paymentId,
      installments: (payment as { installments?: number }).installments ?? null, amountCents });
    return { ok: true, detail: 'link-pago' };
  });
}

/**
 * Aviso perdido do Mercado Pago: procura o pagamento dos links de cartão em
 * aberto e dos que voltaram do cartão (pagamento tardio vira revisão).
 */
export async function reconcileMpClientLinks(mp: Pick<MercadoPagoApi, 'findPaymentByExternalReference'>) {
  const links = await getPool().query<{ id: string }>(
    `select l.id from public.finance_client_links l
      where l.status = 'open' and (l.method = 'card' or exists (
        select 1 from public.finance_client_link_events e
         where e.link_id = l.id and e.kind = 'method_reset'
           and not exists (select 1 from public.finance_client_link_events r
                            where r.link_id = l.id and r.kind = 'review' and r.detail->>'reason' = 'cartao-apos-troca')))
      order by l.created_at limit 100`);
  for (const link of links.rows) {
    try {
      const payment = await mp.findPaymentByExternalReference(`finance-client-link:${link.id}`);
      if (payment) await applyMpClientLinkPayment(payment);
    } catch {
      // O próximo ciclo tenta de novo.
    }
  }
}
