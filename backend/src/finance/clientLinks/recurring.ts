import { SITE_URL } from '../../store/checkout';
import { createMonthlyTenkaLink } from '../monthlyLinks';
import { logEvent } from './lifecycle';
import { ClientLinkError, type Db } from './model';

/**
 * "Próximos meses" no link do cliente, depois que ele pagou: para a
 * mensalidade, escolher cartão com cobrança automática ou Pix todo mês (pelo
 * link de mensalidade que já existe); para serviço recorrente, receber o Pix a
 * cada vencimento (cobrança do Asaas pelo agendador).
 */
export async function recurringOptions(db: Db, linkId: string) {
  const [monthly, services] = await Promise.all([
    db.query<{ subscription_id: string; project_id: string; description: string; amount_cents: number;
      tracking: boolean; token: string | null; method: string | null }>(
      `select distinct on (ps.id) ps.id as subscription_id, ps.project_id, p.name || ' · ' || ps.service_name as description,
              ps.amount_cents, ps.tracking_only and ps.status = 'active' as tracking, fl.token, fl.method
         from public.finance_client_link_items i
         join public.subscription_payments sp on sp.id = i.subscription_payment_id and sp.client_service_id is null
         join public.project_subscriptions ps on ps.id = sp.subscription_id
         join public.projects p on p.id = ps.project_id
         left join public.finance_subscription_links fl on fl.subscription_id = ps.id and fl.revoked_at is null
        where i.link_id = $1 and ps.frequency = 'monthly'`, [linkId]),
    db.query<{ service_id: string; name: string; frequency: string; amount_cents: number; next_due_date: string;
      tracking: boolean }>(
      `select distinct on (cs.id) cs.id as service_id, cs.name, cs.frequency, cs.amount_cents,
              cs.next_due_date::text as next_due_date, cs.tracking_only as tracking
         from public.finance_client_link_items i
         join public.subscription_payments sp on sp.id = i.subscription_payment_id
         join public.client_services cs on cs.id = sp.client_service_id
        where i.link_id = $1 and cs.status = 'active' and cs.frequency <> 'once'`, [linkId]),
  ]);
  return {
    monthly: monthly.rows.map((r) => ({ subscriptionId: r.subscription_id, description: r.description,
      amountCents: Number(r.amount_cents),
      // tracking: ainda sem forma de pagamento; com link: já escolheu (ou falta escolher na página da mensalidade).
      state: r.method ? 'chosen' : r.token ? 'link' : r.tracking ? 'tracking' : 'managed',
      url: r.token && !r.method ? `${SITE_URL}/mensalidade/${r.token}` : null })),
    services: services.rows.map((r) => ({ serviceId: r.service_id, name: r.name, frequency: r.frequency,
      amountCents: Number(r.amount_cents), nextDue: r.next_due_date, pixEachDue: !r.tracking })),
  };
}

async function paidLinkWith(db: Db, token: string, column: 'subscription_id' | 'client_service_id', id: string) {
  const { rows } = await db.query<{ id: string; project_id: string }>(
    `select l.id, sp.project_id from public.finance_client_links l
       join public.finance_client_link_items i on i.link_id = l.id
       join public.subscription_payments sp on sp.id = i.subscription_payment_id
      where l.token = $1 and l.status = 'paid' and sp.${column} = $2 limit 1`, [token, id]);
  if (!rows[0]) throw new ClientLinkError('opcao-indisponivel');
  return rows[0];
}

/** Mensalidade: abre a página da mensalidade (Pix todo mês ou cartão automático) a partir do mês seguinte. */
export async function startMonthlyRecurrence(db: Db, token: string, subscriptionId: string): Promise<string> {
  const link = await paidLinkWith(db, token, 'subscription_id', subscriptionId);
  const created = await createMonthlyTenkaLink(db, link.project_id, null, { fromTracking: true });
  if (typeof created === 'string') throw new ClientLinkError(`mensalidade-${created}`);
  await logEvent(db, link.id, 'recurring_link', { subscriptionId });
  return `${SITE_URL}/mensalidade/${created.token}`;
}

/** Serviço recorrente: passa a ter o Pix gerado pelo Asaas a cada vencimento (sai de "só acompanhamento"). */
export async function enableServicePixEachDue(db: Db, token: string, serviceId: string): Promise<void> {
  const link = await paidLinkWith(db, token, 'client_service_id', serviceId);
  const { rows } = await db.query<{ name: string }>(
    `update public.client_services set tracking_only = false, billing_type = 'PIX'
      where id = $1 and status = 'active' and tracking_only returning name`, [serviceId]);
  if (rows[0]) await logEvent(db, link.id, 'service_pix', { serviceId, name: rows[0].name });
}
