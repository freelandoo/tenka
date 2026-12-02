import { getPool, withActor } from '../db/pool';
import { followingMonthlyDueDate } from './dueDate';
import { cancelReservedMonths } from './clientLinks/recurring';
import { reaisToCents, type MercadoPagoApi, type MpAuthorizedPayment,
  type MpPayment, type MpPreapproval } from '../payments/mercadopago';

type MpReader = Pick<MercadoPagoApi, 'getPreapproval' | 'searchAuthorizedPayments' | 'getPayment'>;

function subscriptionId(reference: unknown): string | null {
  const match = /^finance-subscription:([0-9a-f-]{36})$/i.exec(String(reference ?? ''));
  return match?.[1] ?? null;
}

export async function applyMpSubscriptionPreapproval(pre: MpPreapproval): Promise<boolean> {
  const id = subscriptionId(pre.external_reference);
  const found = await getPool().query<{ id: string; token: string; subscription_id: string; project_id: string;
    mp_preapproval_id: string | null }>(
    `select l.id, l.token, l.subscription_id, ps.project_id, l.mp_preapproval_id
       from public.finance_subscription_links l
       join public.project_subscriptions ps on ps.id = l.subscription_id
      where l.revoked_at is null
        and (($1::text is not null and l.id::text = $1) or l.mp_preapproval_id = $2)
      limit 1`, [id, pre.id]);
  const link = found.rows[0];
  if (!link) return false;
  // Um aviso pode chegar antes de a resposta do POST ser gravada. O ID do MP
  // só é adotado se a escolha já foi travada como cartão.
  await withActor(null, async (db) => {
    await db.query('select id from public.projects where id = $1 for update', [link.project_id]);
    const locked = await db.query<{ method: string; mp_preapproval_id: string | null;
      revoked_at: string | null; method_change_pending: boolean }>(
      'select method, mp_preapproval_id, revoked_at, method_change_pending from public.finance_subscription_links where id = $1 for update', [link.id]);
    if (locked.rows[0]?.method !== 'card'
      || locked.rows[0].revoked_at || locked.rows[0].method_change_pending
      || (locked.rows[0].mp_preapproval_id && locked.rows[0].mp_preapproval_id !== pre.id)) return;
    const status = String(pre.status ?? '').toLowerCase();
    await db.query(
      `update public.finance_subscription_links set mp_preapproval_id = $2,
          checkout_state = case when $3 = 'uncertain' and checkout_url = '' then 'uncertain'
            else checkout_state end where id = $1`, [link.id, pre.id, status]);
    if (status === 'authorized') {
      await db.query(
        `update public.project_subscriptions set status = 'active', app_managed = false,
            started_at = coalesce(started_at, now()),
            hosting_status = case when hosting_status = 'legacy' then hosting_status else 'authorized' end
          where id = $1`, [link.subscription_id]);
      await db.query('update public.projects set subscription_active = true where id = $1', [link.project_id]);
      // Mês reservado pelo link de cobrança do cliente: agora a assinatura cobra, sai de "em aberto".
      await cancelReservedMonths(db, link.token);
    } else if (['cancelled', 'paused'].includes(status)) {
      await db.query(
        `update public.project_subscriptions set status = $2, app_managed = false,
            hosting_status = case when hosting_status = 'legacy' then hosting_status else 'checkout_cancelled' end
          where id = $1`, [link.subscription_id, status === 'cancelled' ? 'cancelled' : 'inactive']);
      await db.query('update public.projects set subscription_active = false where id = $1', [link.project_id]);
    }
  });
  return true;
}

export async function applyMpSubscriptionAuthorized(
  ap: MpAuthorizedPayment, payment?: MpPayment | null,
): Promise<boolean> {
  if (!ap.preapproval_id) return false;
  const found = await getPool().query<{
    subscription_id: string; project_id: string; amount_cents: number;
    method: string; first_due_date: string; due_day: number; revoked_at: string | null;
  }>(
    `select l.subscription_id, ps.project_id, ps.due_day, l.amount_cents, l.method, l.revoked_at,
            l.first_due_date::text
       from public.finance_subscription_links l
       join public.project_subscriptions ps on ps.id = l.subscription_id
      where l.mp_preapproval_id = $1`, [ap.preapproval_id]);
  const link = found.rows[0];
  if (!link || link.method !== 'card') return false;
  const date = ap.debit_date ?? ap.date_created ?? payment?.date_approved;
  if (!date || !/^\d{4}-\d{2}-\d{2}/.test(date)) throw new Error('Fatura MP sem data para identificar competência.');
  const dueDate = date.slice(0, 10);
  const competence = `${dueDate.slice(0, 7)}-01`;
  const authId = String(ap.id);
  const paymentId = payment?.id != null ? String(payment.id)
    : ap.payment?.id != null ? String(ap.payment.id) : null;
  const status = String(payment?.status ?? ap.payment?.status ?? ap.status ?? '').toLowerCase();
  const paid = ['approved', 'processed'].includes(status);
  const amount = reaisToCents(payment?.transaction_amount ?? ap.transaction_amount);
  const refundedCents = reaisToCents(payment?.transaction_amount_refunded);
  const refundEvent = status === 'refunded' || status === 'charged_back';
  const fullRefund = refundEvent && (refundedCents === 0 || refundedCents >= amount - 1);
  const partialRefund = refundedCents > 0 && refundedCents < amount;
  if (paid && amount + 1 < Number(link.amount_cents)) {
    // Não transforma pagamento parcial em mensalidade quitada.
    await getPool().query(
      `insert into public.finance_subscription_payment_conflicts
        (subscription_id, mp_authorized_payment_id, competence, reason)
       values ($1,$2,$3::date,'valor-divergente') on conflict do nothing`,
      [link.subscription_id, authId, competence]);
    return true;
  }
  await withActor(null, async (db) => {
    await db.query('select id from public.projects where id = $1 for update', [link.project_id]);
    const duplicate = await db.query<{ id: string }>(
      `select id from public.subscription_payments
        where project_id = $1 and competence = $2::date and client_service_id is null
          and status <> 'cancelled'
          and mp_authorized_payment_id is distinct from $3
        limit 1`, [link.project_id, competence, authId]);
    if (paid && duplicate.rows[0]) {
      await db.query(
        `insert into public.finance_subscription_payment_conflicts
          (subscription_id, mp_authorized_payment_id, competence, reason)
         values ($1,$2,$3::date,'competencia-ja-quitada') on conflict do nothing`,
        [link.subscription_id, authId, competence]);
      return;
    }
    const localStatus = fullRefund ? status === 'charged_back' ? 'chargeback' : 'refunded'
      : paid || partialRefund ? 'received'
        : ['rejected', 'cancelled'].includes(status) ? 'failed' : 'pending';
    await db.query(
      `insert into public.subscription_payments
        (project_id, subscription_id, competence, amount_cents, due_date, status,
         source, billing_type, provider_status, mp_authorized_payment_id, mp_payment_id,
         mp_preapproval_id,
         paid_at, received_at, payment_date, refunded_amount_cents)
       values ($1,$2,$3::date,$4::bigint,$5::date,$6,'mercadopago','CREDIT_CARD',$7,$8,$9,$14,
         case when $10::boolean then coalesce($11::timestamptz,now()) end,
         case when $10::boolean then coalesce($11::timestamptz,now()) end,
         case when $10::boolean then coalesce($11::date,now()::date) end,
         case when $12::boolean then $13::bigint else null end)
       on conflict (mp_authorized_payment_id) where mp_authorized_payment_id is not null
       do update set status = excluded.status, provider_status = excluded.provider_status,
         mp_payment_id = coalesce(excluded.mp_payment_id, subscription_payments.mp_payment_id),
         mp_preapproval_id = excluded.mp_preapproval_id,
         paid_at = coalesce(subscription_payments.paid_at, excluded.paid_at),
         received_at = coalesce(subscription_payments.received_at, excluded.received_at),
         payment_date = coalesce(subscription_payments.payment_date, excluded.payment_date),
         refunded_amount_cents = excluded.refunded_amount_cents`,
      [link.project_id, link.subscription_id, competence, amount, dueDate, localStatus,
        status.toUpperCase(), authId, paymentId, paid || partialRefund,
        payment?.date_approved ?? null, refundEvent || partialRefund, fullRefund && refundedCents === 0
          ? amount : refundedCents, ap.preapproval_id]);
    const activeLink = await db.query(`select 1 from public.finance_subscription_links
      where mp_preapproval_id = $1 and revoked_at is null and not method_change_pending`, [ap.preapproval_id]);
    if ((paid || partialRefund) && activeLink.rows[0]) {
      await db.query(
        `update public.project_subscriptions set status = 'active', app_managed = false,
            next_due_date = greatest(next_due_date, $2::date),
            hosting_status = case when hosting_status = 'legacy' then hosting_status else 'active' end
          where id = $1`, [link.subscription_id, followingMonthlyDueDate(dueDate, link.due_day)]);
      await db.query('update public.projects set subscription_active = true where id = $1', [link.project_id]);
    }
  });
  return true;
}

export async function applyMpSubscriptionPayment(payment: MpPayment): Promise<boolean> {
  const id = String(payment.id);
  const found = await getPool().query<{ mp_authorized_payment_id: string;
    preapproval_id: string; due_date: string }>(
    `select sp.mp_authorized_payment_id, sp.mp_preapproval_id as preapproval_id,
            sp.due_date::text
      from public.subscription_payments sp
      where sp.mp_payment_id = $1 and sp.mp_authorized_payment_id is not null limit 1`, [id]);
  if (!found.rows[0]) return false;
  const ap: MpAuthorizedPayment = {
    id: found.rows[0].mp_authorized_payment_id, preapproval_id: found.rows[0].preapproval_id,
    status: payment.status, transaction_amount: payment.transaction_amount,
    debit_date: found.rows[0].due_date, payment: { id, status: payment.status },
  };
  return applyMpSubscriptionAuthorized(ap, payment);
}

export async function reconcileMpSubscriptionPayments(mp: MpReader): Promise<{ checked: number; changed: number }> {
  const links = await getPool().query<{ mp_preapproval_id: string }>(
    `select mp_preapproval_id from public.finance_subscription_links
      where mp_preapproval_id is not null
      order by updated_at limit 100`);
  let changed = 0;
  for (const link of links.rows) {
    try {
      if (await applyMpSubscriptionPreapproval(await mp.getPreapproval(link.mp_preapproval_id))) changed++;
      for (const ap of await mp.searchAuthorizedPayments(link.mp_preapproval_id)) {
        const payment = ap.payment?.id ? await mp.getPayment(String(ap.payment.id)) : null;
        if (await applyMpSubscriptionAuthorized({ ...ap,
          preapproval_id: ap.preapproval_id ?? link.mp_preapproval_id }, payment)) changed++;
      }
    } catch (error) {
      // Os demais contratos continuam conciliando; o próximo ciclo tenta de novo.
      console.error('Falha na conciliação de mensalidade MP', link.mp_preapproval_id, error);
    }
  }
  return { checked: links.rows.length, changed };
}
