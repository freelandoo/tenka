import { SITE_URL } from '../../store/checkout';
import { createMonthlyTenkaLink } from '../monthlyLinks';
import { logEvent } from './lifecycle';
import { ClientLinkError, type Db } from './model';
import { INSTALLMENT_DAYS } from './installments';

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

/**
 * Mensalidades do link ainda em "só acompanhamento": são as que ganham a
 * escolha dos próximos meses depois do pagamento, e o dia de vencimento que o
 * cliente escolhe vale para elas.
 */
const TRACKED_MONTHLY = `select distinct ps.id, coalesce(nullif(ps.service_name, ''), 'Mensalidade') as name,
    ps.amount_cents, ps.due_day, p.name as project_name
  from public.finance_client_link_items i
  join public.subscription_payments sp on sp.id = i.subscription_payment_id and sp.client_service_id is null
  join public.project_subscriptions ps on ps.id = sp.subscription_id
  join public.projects p on p.id = ps.project_id
  where i.link_id = $1 and ps.tracking_only and ps.status = 'active' and ps.frequency = 'monthly'`;

/**
 * Cliente com vencimento central (`client_recurring_billing_settings`): o
 * agendador só gera a mensalidade quando o dia bate com o central, então o
 * dia não pode ser trocado por aqui.
 */
const centralDueDay = async (db: Db, clientId: string) => (await db.query<{ due_day: number }>(
  'select due_day from public.client_recurring_billing_settings where client_id = $1', [clientId])).rows[0]?.due_day ?? null;

/** Antes de pagar: o que se repete nos próximos meses e em que dia vence. */
export async function nextMonthsPreview(db: Db, linkId: string) {
  const [monthly, services, client] = await Promise.all([
    db.query<{ id: string; name: string; amount_cents: number; due_day: number; project_name: string }>(TRACKED_MONTHLY, [linkId]),
    db.query<{ name: string; frequency: string; amount_cents: number }>(
      `select distinct cs.id, cs.name, cs.frequency, cs.amount_cents
         from public.finance_client_link_items i
         join public.subscription_payments sp on sp.id = i.subscription_payment_id
         join public.client_services cs on cs.id = sp.client_service_id
        where i.link_id = $1 and cs.status = 'active' and cs.frequency <> 'once'`, [linkId]),
    db.query<{ client_id: string }>('select client_id from public.finance_client_links where id = $1', [linkId]),
  ]);
  if (!monthly.rows.length && !services.rows.length) return null;
  const central = await centralDueDay(db, client.rows[0]!.client_id);
  return {
    monthly: monthly.rows.map((r) => ({ project: r.project_name, name: r.name, amountCents: Number(r.amount_cents) })),
    services: services.rows.map((r) => ({ name: r.name, frequency: r.frequency, amountCents: Number(r.amount_cents) })),
    /** Dia atual da mensalidade; `dayFixed` quando vem do vencimento central do cliente. */
    dueDay: central ?? monthly.rows[0]?.due_day ?? null,
    dayFixed: central !== null || !monthly.rows.length,
    days: [...INSTALLMENT_DAYS],
  };
}

/** Grava o dia escolhido pelo cliente nas mensalidades do link (só as em acompanhamento, sem vencimento central). */
export async function applyNextDueDay(db: Db, linkId: string, clientId: string, day: number) {
  if (!INSTALLMENT_DAYS.includes(day as 5)) throw new ClientLinkError('dia-invalido');
  if (await centralDueDay(db, clientId) !== null) return;
  const { rows } = await db.query<{ id: string }>(
    `update public.project_subscriptions set due_day = $2
      where id in (select id from (${TRACKED_MONTHLY}) t) and due_day <> $2 returning id`, [linkId, day]);
  if (rows.length) await logEvent(db, linkId, 'due_day', { day, subscriptions: rows.map((r) => r.id) });
}

/**
 * Cartão escolhido num link com mensalidade em "só acompanhamento": a
 * mensalidade sai do pagamento de agora e passa a ser cobrada no cartão
 * automático (assinatura do Mercado Pago pela página da mensalidade), já a
 * partir do mês que estava no link. O resto (etapas, serviços) segue no
 * checkout, em até 6x. Os meses que estavam no link continuam em aberto (fora
 * do link) até o cliente ativar na página da mensalidade: só então são
 * cancelados (ver financeSubscriptionLinks). Se ele não ativar, seguem em
 * aberto e aparecem na cobrança, nada fica sem cobrar.
 *
 * Só quando sobra algo para o checkout e a assinatura começa no mês mais
 * antigo do link; senão volta atrás (savepoint) e o checkout leva tudo, como antes.
 * ponytail: a prévia da página já mostra o cartão sem a mensalidade; no caso raro
 * de voltar atrás, o Mercado Pago mostra o total certo antes de confirmar.
 */
export async function moveMonthlyToCardRecurrence(db: Db, linkId: string,
  items: Array<{ id: string; project_id: string; subscription_payment_id: string | null; card_recurring: boolean; period: string | null }>) {
  const monthly = items.filter((i) => i.card_recurring && i.subscription_payment_id);
  if (!monthly.length || monthly.length === items.length) return;
  await db.query('savepoint card_recurrence');
  const moved: Array<{ token: string; firstDue: string; paymentIds: string[] }> = [];
  const ids = monthly.map((i) => i.subscription_payment_id);
  const before = await db.query<{ id: string; status: string }>(
    'select id, status from public.subscription_payments where id = any($1::uuid[])', [ids]);
  try {
    // Só enquanto o link da mensalidade é criado: ele começa depois do último mês em aberto.
    await db.query(`update public.subscription_payments set status = 'cancelled' where id = any($1::uuid[])`, [ids]);
    await db.query('delete from public.finance_client_link_items where id = any($1::uuid[])', [monthly.map((i) => i.id)]);
    for (const projectId of new Set(monthly.map((i) => i.project_id))) {
      const created = await createMonthlyTenkaLink(db, projectId, null, { fromTracking: true });
      if (typeof created === 'string') throw new Error(created);
      const first = await db.query<{ first_due_date: string }>(
        'select first_due_date::text from public.finance_subscription_links where token = $1', [created.token]);
      const earliest = monthly.filter((i) => i.project_id === projectId).map((i) => i.period ?? '').sort()[0];
      if (first.rows[0]!.first_due_date.slice(0, 7) !== earliest) throw new Error('mes-diferente');
      moved.push({ token: created.token, firstDue: first.rows[0]!.first_due_date,
        paymentIds: monthly.filter((i) => i.project_id === projectId).map((i) => i.subscription_payment_id!) });
    }
    for (const row of before.rows) {
      await db.query('update public.subscription_payments set status = $2 where id = $1', [row.id, row.status]);
    }
  } catch {
    await db.query('rollback to savepoint card_recurrence');
    return;
  }
  await db.query('release savepoint card_recurrence');
  await db.query(`update public.finance_client_links set total_cents = (select sum(amount_cents)
    from public.finance_client_link_items where link_id = $1) where id = $1`, [linkId]);
  for (const m of moved) await logEvent(db, linkId, 'card_recurring', m);
}

/** Cartão automático da mensalidade aberto pelo link (passo 2 do cartão). */
export async function cardRecurrence(db: Db, linkId: string) {
  const { rows } = await db.query<{ token: string; description: string; amount_cents: number; first_due_date: string;
    method: string | null }>(
    `select fl.token, fl.description, fl.amount_cents, fl.first_due_date::text, fl.method
       from public.finance_client_link_events e
       join public.finance_subscription_links fl on fl.token = e.detail->>'token' and fl.revoked_at is null
      where e.link_id = $1 and e.kind = 'card_recurring' order by e.created_at`, [linkId]);
  return rows.map((r) => ({ url: `/mensalidade/${r.token}`, description: r.description, amountCents: Number(r.amount_cents),
    firstDue: r.first_due_date, chosen: r.method === 'card' }));
}

/**
 * Meses que o link de cobrança do cliente reservou para o link de mensalidade
 * `token` (ver moveMonthlyToCardRecurrence) e que nada mais está cobrando.
 * Pix: são cancelados ao escolher (o 1º Pix da mensalidade cobra o mês).
 * Cartão: só quando o Mercado Pago autoriza a assinatura (antes da 1ª cobrança);
 * se o cliente desistir no meio, o mês segue em aberto.
 */
const RESERVED_MONTHS = `select sp.id from public.subscription_payments sp
  where sp.id in (select jsonb_array_elements_text(e.detail->'paymentIds')::uuid
                    from public.finance_client_link_events e
                   where e.kind = 'card_recurring' and e.detail->>'token' = $1)
    and sp.status in ('pending','overdue') and sp.asaas_payment_id is null and sp.mp_payment_id is null
    and not exists (select 1 from public.finance_client_link_items i join public.finance_client_links l on l.id = i.link_id
                     where i.subscription_payment_id = sp.id and l.status = 'open')
    and not exists (select 1 from public.client_billing_batch_items bi
                     where bi.subscription_payment_id = sp.id and bi.status = 'active')`;

export async function reservedMonths(db: Db, token: string): Promise<string[]> {
  return (await db.query<{ id: string }>(RESERVED_MONTHS, [token])).rows.map((r) => r.id);
}

export async function cancelReservedMonths(db: Db, token: string): Promise<void> {
  await db.query(`update public.subscription_payments set status = 'cancelled' where id in (${RESERVED_MONTHS})`, [token]);
}
