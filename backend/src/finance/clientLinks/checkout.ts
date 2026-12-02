import { randomUUID } from 'node:crypto';
import { getPool } from '../../db/pool';
import { asaas, AsaasError } from '../asaas';
import { centsToReais, createPreference, expirePreference, listPaymentsByExternalReference } from '../../payments/mercadopago';
import { isPublicHttps, notificationUrl, SITE_URL } from '../../store/checkout';
import { applyLinkContact, type contactInput } from '../clientContact';
import { queueClientBillingBatchOperation } from '../queue';
import { monthAvailable, stageAvailable } from './availability';
import { chooseInstallments, INSTALLMENT_DAYS, ISSUE_DAYS_BEFORE } from './installments';
import { logEvent, refreshClientLink } from './lifecycle';
import { applyNextDueDay, cardRecurrence, moveMonthlyToCardRecurrence, nextMonthsPreview, recurringOptions } from './recurring';
import { CARD_MAX_INSTALLMENTS, paymentOptions } from './paymentOptions';
import { readCardFeeBps } from '../../db/settings';
import { feeLabel, grossUp } from '../../store/cart';
import { ClientLinkError, type Db, PAID_SUBSCRIPTION } from './model';
import type { z } from 'zod';

const LINK_SELECT = `select l.*, c.name as client_name, c.cpf_cnpj,
    coalesce(nullif(trim(c.email), ''), l.contact_email) as client_email,
    b.payment_url as pix_url, b.pix_payload, b.status as batch_status
  from public.finance_client_links l
  join public.clients c on c.id = l.client_id
  left join public.client_billing_batches b on b.id = l.billing_batch_id`;

interface LinkRow {
  id: string; token: string; client_id: string; status: string; method: 'pix' | 'card' | null;
  checkout_state: string; mp_checkout_url: string | null; mp_preference_id: string | null;
  mp_payment_id: string | null; billing_batch_id: string | null; total_cents: number;
  client_name: string; cpf_cnpj: string | null; client_email: string | null;
  pix_url: string | null; pix_payload: string | null;
  max_installments: number; installments: number | null; installment_day: number | null;
}

async function linkItems(db: Db, linkId: string) {
  const { rows } = await db.query<{ id: string; project_id: string; project_payment_id: string | null;
    subscription_payment_id: string | null; description: string; amount_cents: number; paid: boolean; payable: boolean;
    due_date: string | null; payment_url: string | null; pix_payload: string | null; project_name: string;
    project_description: string;
    kind: 'stage' | 'monthly' | 'service'; period: string | null; card_recurring: boolean }>(
    `select i.id, i.project_id, i.project_payment_id, i.subscription_payment_id, i.description, i.amount_cents,
            p.name as project_name, p.description as project_description, to_char(sp.competence, 'YYYY-MM') as period,
            case when i.project_payment_id is not null then 'stage'
                 when sp.client_service_id is not null then 'service' else 'monthly' end as kind,
            -- Etapa sem vencimento vence com o que tem data no mesmo link (a mensalidade do mês).
            coalesce(pp.due_date, sp.due_date, (select min(coalesce(pp2.due_date, sp2.due_date))
              from public.finance_client_link_items i2
              left join public.project_payments pp2 on pp2.id = i2.project_payment_id
              left join public.subscription_payments sp2 on sp2.id = i2.subscription_payment_id
             where i2.link_id = i.link_id))::text as due_date, nullif(pp.payment_url, '') as payment_url,
            nullif(pp.pix_payload, '') as pix_payload,
            -- Mensalidade em acompanhamento: no cartão vira cobrança automática (ver moveMonthlyToCardRecurrence).
            coalesce(sp.client_service_id is null and ps.tracking_only and ps.status = 'active' and ps.frequency = 'monthly',
              false) as card_recurring,
            coalesce(case when i.project_payment_id is not null then pp.status = 'paid'
              else sp.status = any($2::text[]) end, false) as paid,
            -- Mesma regra da lista: nada que outro caminho já esteja cobrando.
            coalesce(case when i.project_payment_id is not null then ${stageAvailable('$1', 'l.billing_batch_id')}
              else ${monthAvailable('$1', 'l.billing_batch_id')} end, false) as payable
       from public.finance_client_link_items i
       join public.finance_client_links l on l.id = i.link_id
       join public.projects p on p.id = i.project_id
       left join public.project_payments pp on pp.id = i.project_payment_id
       left join public.subscription_payments sp on sp.id = i.subscription_payment_id
       left join public.project_subscriptions ps on ps.id = sp.subscription_id
      where i.link_id = $1 order by coalesce(pp.due_date, sp.due_date) nulls first, i.description`, [linkId, PAID_SUBSCRIPTION]);
  return rows;
}

/** Pagamentos já feitos que a equipe marcou para mostrar no link. */
export async function shownPaid(db: Db, linkId: string) {
  const { rows } = await db.query<{ project_name: string; name: string; amount_cents: number; paid_on: string | null }>(
    `select p.name as project_name, pp.name, pp.amount_cents, coalesce(pp.payment_date, pp.paid_at::date)::text as paid_on
       from public.finance_client_links l
       join public.project_payments pp on pp.id = any(l.shown_paid_ids) and pp.status = 'paid'
       join public.projects p on p.id = pp.project_id
      where l.id = $1 order by paid_on nulls last`, [linkId]);
  return rows.map((r) => ({ project: r.project_name, label: r.name, amountCents: Number(r.amount_cents), paidOn: r.paid_on }));
}

/** Parcelas do Pix parcelado escolhido neste link que ainda não entraram nele. */
async function upcomingParcels(db: Db, linkId: string) {
  const { rows } = await db.query<{ name: string; due_date: string; amount_cents: number; status: string }>(
    `select pp.name, pp.due_date::text as due_date, pp.amount_cents, pp.status from public.project_payments pp
      where pp.installment_link_id = $1 and pp.status <> 'cancelled'
        and not exists (select 1 from public.finance_client_link_items i where i.link_id = $1 and i.project_payment_id = pp.id)
      order by pp.position`, [linkId]);
  return rows.map((r) => ({ description: r.name, dueDate: r.due_date, amountCents: Number(r.amount_cents), paid: r.status === 'paid' }));
}

/** O que a página do cliente mostra. Abrir o link entra na linha do tempo (no máximo a cada 10 min). */
export async function publicClientLink(db: Db, token: string, track: boolean) {
  const found = await db.query<LinkRow>(`${LINK_SELECT} where l.token = $1`, [token]);
  const link = found.rows[0];
  if (!link) return null;
  if (track && link.status === 'open') {
    await db.query(`insert into public.finance_client_link_events (link_id, kind)
      select $1, 'opened' where not exists (select 1 from public.finance_client_link_events
        where link_id = $1 and kind = 'opened' and created_at > now() - interval '10 minutes')`, [link.id]);
  }
  await refreshClientLink(db, link.id);
  const fresh = (await db.query<LinkRow>(`${LINK_SELECT} where l.id = $1`, [link.id])).rows[0]!;
  const items = await linkItems(db, link.id);
  // Pix parcelado: as etapas de um mesmo projeto, até o máximo definido pela equipe.
  // Mensalidade e serviço do link não entram nas parcelas: seguem à parte (link do mês).
  const stages = items.filter((i) => i.project_payment_id);
  const splittable = fresh.max_installments >= 2 && stages.length > 0 && new Set(stages.map((i) => i.project_id)).size === 1;
  const prefix = (i: { project_name: string }) => `${i.project_name} · `;
  // Etapa: "descrição do projeto — Restante", para o cliente saber a que se refere o valor.
  const label = (i: (typeof items)[number]) => {
    const own = i.description.startsWith(prefix(i)) ? i.description.slice(prefix(i).length) : i.description;
    return i.kind === 'stage' && i.project_description.trim() ? `${i.project_description.trim()} — ${own}` : own;
  };
  return {
    client: fresh.client_name,
    items: items.map((i) => ({ description: i.description, amountCents: Number(i.amount_cents), paid: i.paid,
      project: i.project_name, kind: i.kind, dueDate: i.due_date, period: i.period, label: label(i) })),
    totalCents: Number(fresh.total_cents),
    /** Formas de pagamento já calculadas (antes da escolha). */
    options: !fresh.method && fresh.status === 'open'
      ? paymentOptions(items.map((i) => ({ amountCents: Number(i.amount_cents), kind: i.kind,
        cardRecurring: i.card_recurring && items.some((o) => !o.card_recurring) })),
        await readCardFeeBps(), splittable ? fresh.max_installments : 1) : null,
    /** Como ficam os próximos meses (mensalidade e serviços do link) e o dia de vencimento. */
    nextMonths: fresh.status === 'open' && !fresh.method ? await nextMonthsPreview(db, fresh.id) : null,
    status: fresh.status,
    method: fresh.method,
    checkoutState: fresh.checkout_state,
    pix: fresh.method === 'pix' && (fresh.pix_url || fresh.pix_payload)
      ? { paymentUrl: fresh.pix_url || null, pixPayload: fresh.pix_payload || null } : null,
    checkoutUrl: fresh.method === 'card' && fresh.status === 'open' ? fresh.mp_checkout_url : null,
    installments: !fresh.method && fresh.status === 'open' && splittable
      ? { max: fresh.max_installments, days: [...INSTALLMENT_DAYS] } : null,
    /** Pix parcelado escolhido: cada parcela com vencimento, situação e o Pix quando já gerado. */
    schedule: fresh.installments && !fresh.billing_batch_id ? items.map((i) => ({ description: i.description, dueDate: i.due_date,
      amountCents: Number(i.amount_cents), paid: i.paid,
      pix: !i.paid && (i.payment_url || i.pix_payload) ? { paymentUrl: i.payment_url, pixPayload: i.pix_payload } : null,
      pixFrom: i.due_date ? new Date(Date.parse(i.due_date) - ISSUE_DAYS_BEFORE * 86_400_000).toISOString().slice(0, 10) : null,
    })) : null,
    plan: fresh.installments ? { installments: fresh.installments, day: fresh.installment_day } : null,
    /** Já pagos que a equipe escolheu mostrar (ex.: sinal de entrada). Só exibição. */
    paidBefore: await shownPaid(db, fresh.id),
    /** Cartão: a mensalidade no cartão automático (passo 2), com o link para ativar. */
    cardRecurring: fresh.method === 'card' ? await cardRecurrence(db, fresh.id) : null,
    /** Pix parcelado escolhido aqui: as próximas parcelas (cada uma entra no link do mês com a mensalidade). */
    upcoming: fresh.installments && fresh.billing_batch_id ? await upcomingParcels(db, fresh.id) : null,
    /** Depois de pago: como seguem a mensalidade e os serviços do link nos próximos meses. */
    recurring: fresh.status === 'paid' ? await recurringOptions(db, fresh.id) : null,
    missing: [...(fresh.client_email?.trim() ? [] : ['email']),
      ...((fresh.cpf_cnpj ?? '').replace(/\D/g, '') ? [] : ['document'])],
  };
}

/**
 * Escolha do cliente. Pix: uma cobrança consolidada no Asaas com o total.
 * Cartão: o link fica travado em cartão e o checkout é criado em seguida.
 * A escolha não muda depois; para outra forma, a equipe gera outro link.
 */
export async function chooseClientLinkMethod(db: Db, token: string, method: 'pix' | 'card',
  contact: z.infer<typeof contactInput>, plan?: { installments: number; day: number },
  dueDay?: number): Promise<{ linkId: string; createCheckout: boolean }> {
  const found = await db.query<LinkRow>(`${LINK_SELECT} where l.token = $1 for update of l`, [token]);
  let link = found.rows[0];
  if (!link || link.status !== 'open') throw new ClientLinkError('link-indisponivel');
  if (link.method) {
    if (link.method !== method) throw new ClientLinkError('metodo-ja-escolhido');
    return { linkId: link.id, createCheckout: method === 'card' && link.checkout_state === 'open' };
  }
  if (contact.email || contact.cpfCnpj) {
    await applyLinkContact(db, { table: 'finance_client_links', id: link.id }, link.client_id, contact);
    link = (await db.query<LinkRow>(`${LINK_SELECT} where l.id = $1`, [link.id])).rows[0]!;
  }
  let items = await linkItems(db, link.id);
  if (items.some((i) => !i.payable)) throw new ClientLinkError('itens-alterados');
  // Dia de vencimento das próximas mensalidades, escolhido pelo cliente na mesma tela.
  if (dueDay !== undefined) await applyNextDueDay(db, link.id, link.client_id, dueDay);

  if (method === 'pix') {
    if (!(link.cpf_cnpj ?? '').replace(/\D/g, '')) throw new ClientLinkError('cpf-cnpj-obrigatorio');
    // Pix parcelado: o link fica com a 1ª parcela + o resto que já estava nele, num Pix só (abaixo).
    if (plan) {
      await chooseInstallments(db, link, items, plan.installments, plan.day);
      link = (await db.query<LinkRow>(`${LINK_SELECT} where l.id = $1`, [link.id])).rows[0]!;
      items = await linkItems(db, link.id);
    }
    const batchId = randomUUID();
    await db.query(
      `insert into public.client_billing_batches
         (id, client_id, anchor_project_id, due_date, amount_cents, billing_type, status, external_reference, created_by)
       values ($1, $2, $3, (timezone('America/Sao_Paulo', now())::date + 3), $4, 'PIX', 'queued', $5, null)`,
      [batchId, link.client_id, items[0]!.project_id, link.total_cents, `client-billing:${batchId}`]);
    for (const item of items) {
      await db.query(
        `insert into public.client_billing_batch_items
           (batch_id, project_id, kind, subscription_payment_id, project_payment_id, amount_cents, previous_asaas_payment_id, previous_payment_url)
         values ($1, $2, $3, $4, $5, $6, null, '')`,
        [batchId, item.project_id, item.project_payment_id ? 'project_payment' : 'subscription',
          item.subscription_payment_id, item.project_payment_id, item.amount_cents]);
    }
    await db.query(`update public.project_payments set sync_status = 'queued', sync_error = null
      where id = any($1::uuid[]) and sync_status in ('local','failed')`,
    [items.filter((i) => i.project_payment_id).map((i) => i.project_payment_id)]);
    const queued = await queueClientBillingBatchOperation(db as unknown as Parameters<typeof queueClientBillingBatchOperation>[0], items[0]!.project_id, batchId,
      { itemCount: items.length, clientLinkId: link.id }, 'Link de cobrança do cliente');
    if (!queued) throw new ClientLinkError('cobranca-em-andamento');
    await db.query(`update public.finance_client_links set method = 'pix', billing_batch_id = $2,
      checkout_state = 'creating', chosen_at = now() where id = $1`, [link.id, batchId]);
    await logEvent(db, link.id, 'chosen', { method: 'pix', ...(plan ? plan : {}) });
    return { linkId: link.id, createCheckout: false };
  }

  if (!link.client_email?.trim()) throw new ClientLinkError('email-obrigatorio');
  // Mensalidade vai para o cartão automático; o checkout fica com o resto.
  await moveMonthlyToCardRecurrence(db, link.id, items);
  await db.query(`update public.finance_client_links set method = 'card', checkout_state = 'open', chosen_at = now()
    where id = $1`, [link.id]);
  await logEvent(db, link.id, 'chosen', { method: 'card', feeCents: cardFeeCents(items, await readCardFeeBps()) });
  return { linkId: link.id, createCheckout: true };
}

/**
 * Chave de idempotência do checkout: nova a cada volta do cartão, senão o
 * Mercado Pago devolveria a preferência já expirada.
 */
async function checkoutKey(linkId: string): Promise<string> {
  const { rows } = await getPool().query<{ resets: number }>(
    `select count(*)::int as resets from public.finance_client_link_events where link_id = $1 and kind = 'method_reset'`,
    [linkId]);
  const resets = rows[0]?.resets ?? 0;
  return resets ? `client-link:${linkId}:r${resets}` : `client-link:${linkId}`;
}

/** Status do Mercado Pago que já são (ou podem virar) pagamento: não dá para trocar. */
const MP_IN_FLIGHT = ['approved', 'authorized', 'in_process', 'pending', 'in_mediation'];

/**
 * Cliente escolheu sem querer e quer voltar: libera a escolha de novo.
 *
 * Cartão: sem pagamento no Mercado Pago (nem em análise). O checkout antigo é
 * expirado; se ainda assim chegar um pagamento por ele, vai para revisão (ver
 * mpPayment.ts) e nada é baixado em dobro.
 *
 * Pix à vista: a cobrança do Asaas é apagada antes (só se estiver em aberto) e
 * os itens voltam a ficar livres. Pix parcelado não volta por aqui.
 */
export async function resetClientLinkMethod(db: Db, token: string,
  mp: { listPayments: typeof listPaymentsByExternalReference; expire: typeof expirePreference } =
  { listPayments: listPaymentsByExternalReference, expire: expirePreference }): Promise<void> {
  const { rows } = await db.query<LinkRow>(`${LINK_SELECT} where l.token = $1 for update of l`, [token]);
  const link = rows[0];
  if (!link || link.status !== 'open') throw new ClientLinkError('link-indisponivel');
  if (link.method === 'pix') return resetPixChoice(db, link);
  if (link.method !== 'card') throw new ClientLinkError('troca-indisponivel');
  if (link.checkout_state === 'uncertain') throw new ClientLinkError('checkout-incerto-revisao-necessaria');
  // Checkout ainda sendo criado: a preferência nova ficaria viva depois da troca.
  if (link.checkout_state !== 'ready' && link.checkout_state !== 'open') throw new ClientLinkError('troca-tente-novamente');
  if (link.mp_payment_id) throw new ClientLinkError('pagamento-em-andamento');
  // ponytail: com a mensalidade já passada para o cartão automático, não volta (desfazer exigiria reabrir os meses).
  if ((await cardRecurrence(db, link.id)).length) throw new ClientLinkError('troca-indisponivel');
  // Todos os pagamentos da referência, não só o "principal": um em análise mais
  // antigo não pode passar despercebido atrás de um recusado mais novo.
  const payments = await mp.listPayments(`finance-client-link:${link.id}`).catch(() => {
    throw new ClientLinkError('troca-tente-novamente');
  });
  if (payments.some((p) => MP_IN_FLIGHT.includes(String(p.status ?? '').toLowerCase()))) {
    throw new ClientLinkError('pagamento-em-andamento');
  }
  // Melhor esforço: sem expirar, um pagamento tardio ainda cai em revisão.
  if (link.mp_preference_id) await mp.expire(link.mp_preference_id).catch(() => undefined);
  await db.query(`update public.finance_client_links set method = null, checkout_state = 'open',
    mp_preference_id = null, mp_checkout_url = null, chosen_at = null where id = $1`, [link.id]);
  await logEvent(db, link.id, 'method_reset', { from: 'card', preferenceId: link.mp_preference_id });
}

/** Situações do Asaas em que a cobrança ainda pode ser apagada sem dinheiro envolvido. */
const ASAAS_OPEN = ['PENDING', 'OVERDUE'];

/**
 * Volta do Pix à vista: apaga a cobrança consolidada no Asaas e libera os
 * itens. Recusa enquanto o Pix ainda está sendo gerado (o worker poderia
 * criar a cobrança depois de liberada) e se o Asaas já mostra pagamento.
 * Se o pagamento chegar mesmo assim, o webhook manda para revisão (worker.ts).
 */
async function resetPixChoice(db: Db, link: LinkRow, api: Pick<typeof asaas, 'getPayment' | 'findPayment' | 'deletePayment'> = asaas) {
  if (link.installments || !link.billing_batch_id) throw new ClientLinkError('troca-indisponivel');
  const { rows } = await db.query<{ status: string; asaas_payment_id: string | null; external_reference: string; in_flight: boolean }>(
    `select b.status, b.asaas_payment_id, b.external_reference,
            exists (select 1 from public.asaas_operations o where o.billing_batch_id = b.id
                     and o.status in ('pending','processing','uncertain')) as in_flight
       from public.client_billing_batches b where b.id = $1 for update`, [link.billing_batch_id]);
  const batch = rows[0];
  if (!batch) throw new ClientLinkError('troca-indisponivel');
  if (batch.status === 'paid') throw new ClientLinkError('pagamento-em-andamento');
  if (batch.in_flight) throw new ClientLinkError('troca-tente-novamente');
  if (batch.status !== 'cancelled') {
    const payment = await (batch.asaas_payment_id
      ? api.getPayment(batch.asaas_payment_id)
      : api.findPayment(batch.external_reference)).catch((error) => {
      if (error instanceof AsaasError && error.status === 404) return null;
      throw new ClientLinkError('troca-tente-novamente');
    });
    if (payment && !payment.deleted) {
      if (!ASAAS_OPEN.includes(String(payment.status ?? '').toUpperCase())) throw new ClientLinkError('pagamento-em-andamento');
      await api.deletePayment(payment.id).catch((error) => {
        if (!(error instanceof AsaasError && error.status === 404)) throw new ClientLinkError('troca-tente-novamente');
      });
    }
  }
  await db.query(`update public.client_billing_batches set status = 'cancelled', provider_status = 'DELETED'
    where id = $1 and status <> 'paid'`, [link.billing_batch_id]);
  await db.query(`update public.client_billing_batch_items set status = 'cancelled' where batch_id = $1 and status = 'active'`,
    [link.billing_batch_id]);
  // Tentativa que falhou e voltaria a rodar não tem mais o que criar: descarta.
  await db.query(`update public.asaas_operations set status = 'discarded'
    where billing_batch_id = $1 and status = 'failed'`, [link.billing_batch_id]);
  // A escolha do Pix marcou as etapas como "em sincronização": voltam a ficar livres.
  await db.query(`update public.project_payments pp set sync_status = 'local'
      from public.client_billing_batch_items bi
     where bi.batch_id = $1 and bi.project_payment_id = pp.id
       and pp.status in ('pending','overdue') and pp.asaas_payment_id is null and pp.sync_status = 'queued'`,
  [link.billing_batch_id]);
  await db.query(`update public.finance_client_links set method = null, billing_batch_id = null, checkout_state = 'open',
    chosen_at = null where id = $1`, [link.id]);
  await logEvent(db, link.id, 'method_reset', { from: 'pix', batchId: link.billing_batch_id,
    asaasPaymentId: batch.asaas_payment_id });
}

/** Taxa do cartão do link: só sobre as etapas (avulso); mensalidade e serviço saem cheios. */
function cardFeeCents(items: Array<{ project_payment_id: string | null; amount_cents: number }>, bps: number) {
  const stages = items.filter((i) => i.project_payment_id).reduce((sum, i) => sum + Number(i.amount_cents), 0);
  return grossUp(stages, bps) - stages;
}

/** Checkout do Mercado Pago com todos os itens; o cliente escolhe as parcelas (juros por conta dele). */
export async function createClientLinkCheckout(linkId: string): Promise<void> {
  const claimed = await getPool().query<LinkRow>(
    `update public.finance_client_links set checkout_state = 'creating'
      where id = $1 and method = 'card' and checkout_state = 'open' returning *`, [linkId]);
  if (!claimed.rows[0]) return;
  const link = (await getPool().query<LinkRow>(`${LINK_SELECT} where l.id = $1`, [linkId])).rows[0]!;
  const items = await linkItems(getPool(), linkId);
  const feeBps = await readCardFeeBps();
  const feeCents = cardFeeCents(items, feeBps);
  const backUrl = `${SITE_URL}/pagar/${link.token}`;
  const notify = notificationUrl();
  try {
    const preference = await createPreference({
      items: [...items.map((i) => ({ id: i.id, title: i.description.slice(0, 250), quantity: 1,
        unit_price: centsToReais(Number(i.amount_cents)), currency_id: 'BRL' })),
      // Taxa do cartão como linha própria, só sobre as etapas (mesma regra da Loja).
      ...(feeCents > 0 ? [{ id: 'taxa-cartao', title: feeLabel(feeBps), quantity: 1,
        unit_price: centsToReais(feeCents), currency_id: 'BRL' }] : [])],
      external_reference: `finance-client-link:${linkId}`,
      payer: { name: link.client_name, email: link.client_email },
      back_urls: { success: backUrl, failure: backUrl, pending: backUrl },
      ...(isPublicHttps(backUrl) ? { auto_return: 'approved' } : {}),
      ...(notify ? { notification_url: notify } : {}),
      payment_methods: {
        excluded_payment_types: [{ id: 'bank_transfer' }, { id: 'ticket' }, { id: 'debit_card' }, { id: 'prepaid_card' }],
        installments: CARD_MAX_INSTALLMENTS,
      },
      statement_descriptor: 'TENKA',
    }, await checkoutKey(linkId));
    const saved = await getPool().query(`update public.finance_client_links set checkout_state = 'ready', mp_preference_id = $2,
      mp_checkout_url = $3 where id = $1 and method = 'card' and checkout_state = 'creating' returning id`,
    [linkId, preference.id, preference.init_point ?? '']);
    // O link mudou enquanto o checkout era criado: a preferência nova não pode ficar viva.
    if (!saved.rows[0]) await expirePreference(preference.id).catch(() => undefined);
  } catch (error) {
    // Resposta incerta: uma preferência duplicada permitiria dois pagamentos. Fica para revisão.
    await getPool().query(`update public.finance_client_links set checkout_state = 'uncertain'
      where id = $1 and mp_preference_id is null`, [linkId]);
    await logEvent(getPool(), linkId, 'checkout_uncertain', { error: error instanceof Error ? error.message : 'erro' });
    throw new ClientLinkError('checkout-incerto-revisao-necessaria');
  }
}
