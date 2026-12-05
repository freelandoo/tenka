import { splitStageForPartialPayment } from '../planAdjustments';
import { IN_OPEN_CLIENT_LINK } from '../clientLinks/availability';
import { type Db, type LineOutcome, type ReconcileLine, ReconcileError } from './model';

/** O que todo tratador de linha precisa saber sobre a conciliação em curso. */
export interface LineContext {
  db: Db;
  paymentId: string;
  userId: string | null;
  clientId: string;
  /** Data em que o dinheiro entrou; vira a data de pagamento do que for quitado. */
  paidOn: string;
}

type LineHandler = (ctx: LineContext, line: ReconcileLine) => Promise<LineOutcome>;

/** Toda linha aponta para um projeto do cliente da conciliação. */
async function ownProject(ctx: LineContext, projectId: string | null | undefined): Promise<string> {
  if (!projectId) throw new ReconcileError('projeto-obrigatorio');
  const ok = await ctx.db.query('select 1 from public.projects where id = $1 and client_id = $2', [projectId, ctx.clientId]);
  if (!ok.rows[0]) throw new ReconcileError('projeto-de-outro-cliente');
  return projectId;
}

/** Cobrança num link do cliente aberto: o cliente pode pagar por lá; revogue o link antes. */
async function refuseIfInClientLink(ctx: LineContext, column: 'project_payment_id' | 'subscription_payment_id', id: string) {
  const { rows } = await ctx.db.query(`select 1 where ${IN_OPEN_CLIENT_LINK(column, '$1')}`, [id]);
  if (rows[0]) throw new ReconcileError('cobranca-em-link-do-cliente');
}

/** Only an unchosen Tenka link can be retired when the money arrived elsewhere.
 * A chosen Pix/card link may still collect, so it must be resolved separately. */
async function retireUnchosenMonthLinks(ctx: LineContext, id: string) {
  const links = await ctx.db.query<{ id: string; method: string | null; item_count: number }>(
    `select l.id, l.method, (select count(*)::int from public.finance_client_link_items all_items where all_items.link_id = l.id) as item_count from public.finance_client_link_items i
      join public.finance_client_links l on l.id = i.link_id
      where i.subscription_payment_id = $1 and l.status = 'open' for update of l`, [id]);
  if (links.rows.some((link) => link.method !== null || Number(link.item_count) !== 1))
    throw new ReconcileError('cobranca-em-link-do-cliente');
  for (const link of links.rows) {
    await ctx.db.query(`update public.finance_client_links
      set status = 'revoked', revoked_at = now() where id = $1 and status = 'open' and method is null`, [link.id]);
  }
}
/** A credit application is also a receipt, even though it is not an allocation. */
async function refuseIfAlreadyProven(ctx: LineContext, column: 'project_payment_id' | 'subscription_payment_id', id: string) {
  const { rows } = await ctx.db.query(`select 1 where
    exists (select 1 from public.external_payment_allocations a where a.${column} = $1)
    or exists (select 1 from public.external_credit_applications ca where ca.${column} = $1)`, [id]);
  if (rows[0]) throw new ReconcileError('cobranca-ja-comprovada');
}

function sameAmount(expected: number, line: ReconcileLine) {
  if (Number(expected) !== line.amountCents) throw new ReconcileError('valor-diferente-da-cobranca');
}

async function logLocalReceipt(ctx: LineContext, projectId: string, paymentName: string,
  amountCents: number, extra: Record<string, unknown> = {}) {
  await ctx.db.query(`insert into public.project_activity (project_id, actor_id, action, metadata)
      values ($1, $2, 'pagamento_baixa_local', $3::jsonb)`,
  [projectId, ctx.userId, JSON.stringify({ source: 'pix-direto', asaasPaymentId: ctx.paymentId,
    paymentName, amountCents, paymentDate: ctx.paidOn, ...extra })]);
}

/** Etapa de projeto: comprovar baixa existente, quitar em aberto ou quitar cancelada no Asaas. */
const projectPayment: LineHandler = async (ctx, line) => {
  const found = await ctx.db.query<{ project_id: string; status: string; amount_cents: number; name: string;
    provider: boolean; chosen: boolean; asaas_payment_id: string | null; mp_payment_id: string | null }>(
    `select pp.project_id, pp.status, pp.amount_cents, pp.name, pp.asaas_payment_id, pp.mp_payment_id,
            (pp.asaas_payment_id is not null or pp.mp_payment_id is not null) as provider,
            exists (select 1 from public.finance_project_payment_links l where l.project_payment_id = pp.id
                     and l.revoked_at is null and l.method is not null) as chosen
       from public.project_payments pp where pp.id = $1 for update`, [line.projectPaymentId]);
  const target = found.rows[0];
  if (!target) throw new ReconcileError('cobranca-inexistente');
  const ownCharge = target.asaas_payment_id === ctx.paymentId;
  const projectId = await ownProject(ctx, target.project_id);
  await refuseIfAlreadyProven(ctx, 'project_payment_id', line.projectPaymentId!);
  // Baixa existente comprova o valor inteiro; quitar pode ser parcial.
  if (line.kind === 'existing') sameAmount(target.amount_cents, line);
  else if (line.amountCents > Number(target.amount_cents)) throw new ReconcileError('valor-maior-que-a-etapa');

  if (line.kind === 'existing') {
    if (target.status !== 'paid' || target.provider) throw new ReconcileError('baixa-invalida');
    return { projectId, projectPaymentId: line.projectPaymentId };
  }
  const remainder = line.remainder === 'paid_before'
    ? { mode: 'paid_before' as const, paidOn: line.remainderPaidOn ?? '' }
    : { mode: line.remainder === 'waived' ? 'waived' as const : 'open' as const };
  if (remainder.mode === 'paid_before' && !remainder.paidOn) throw new ReconcileError('data-do-pagamento-anterior');
  let undo: LineOutcome['undo'] = { prevStatus: target.status };
  if (target.status === 'cancelled') {
    undo = { ...undo, ...await splitStageForPartialPayment(ctx.db, line.projectPaymentId!, line.amountCents, ctx.userId, remainder) };
    // Cancelada no provedor e paga por fora: mesma baixa local do "marcar como
    // paga" de cobrança cancelada, com o Pix como comprovante.
    await ctx.db.query(`update public.project_payments
        set status = 'paid', paid_at = $2::date::timestamptz, payment_date = $2::date,
            asaas_payment_id = null, asaas_installment_id = null, external_reference = null,
            payment_url = '', bank_slip_url = '', pix_payload = '', billing_type = 'PIX',
            provider_status = 'CANCELLED_PAID_LOCALLY', provider_event_at = now(),
            sync_status = 'local', sync_error = null, external_receipt_pending_at = null
      where id = $1`, [line.projectPaymentId, ctx.paidOn]);
    await logLocalReceipt(ctx, projectId, target.name, line.amountCents, { from: 'cancelled' });
  } else {
    if (!['pending', 'overdue'].includes(target.status)) throw new ReconcileError('cobranca-nao-esta-em-aberto');
    // Cobrança emitida no provedor recebe baixa no fluxo próprio, senão ele segue cobrando.
    if ((target.provider && !ownCharge) || target.mp_payment_id || (target.chosen && !ownCharge)) throw new ReconcileError('cobranca-emitida');
    if (!ownCharge) await refuseIfInClientLink(ctx, 'project_payment_id', line.projectPaymentId!);
    // Pago em parte: a diferença segue a escolha do operador (aberta, paga antes ou dispensada).
    undo = { ...undo, ...await splitStageForPartialPayment(ctx.db, line.projectPaymentId!, line.amountCents, ctx.userId, remainder) };
    await ctx.db.query(`update public.project_payments set status = 'paid', paid_at = $2::date::timestamptz,
        payment_date = $2::date, billing_type = 'PIX', external_receipt_pending_at = null where id = $1`,
    [line.projectPaymentId, ctx.paidOn]);
    // Link Tenka ainda sem método escolhido deixa de oferecer pagamento.
    if (!ownCharge) await ctx.db.query(`update public.finance_project_payment_links set revoked_at = now()
        where project_payment_id = $1 and revoked_at is null`, [line.projectPaymentId]);
    if (!ownCharge) await logLocalReceipt(ctx, projectId, target.name, line.amountCents);
  }
  return { projectId, projectPaymentId: line.projectPaymentId, undo };
};

/** Mensalidade ou serviço já existente: comprovar baixa ou quitar competência em aberto. */
const subscriptionPayment: LineHandler = async (ctx, line) => {
  const found = await ctx.db.query<{ project_id: string; status: string; amount_cents: number; source: string;
    provider: boolean; linked: boolean; asaas_payment_id: string | null; mp_payment_id: string | null }>(
    `select sp.project_id, sp.status, sp.amount_cents, sp.source, sp.asaas_payment_id, sp.mp_payment_id,
            (sp.asaas_payment_id is not null or sp.mp_payment_id is not null) as provider,
            exists (select 1 from public.finance_subscription_links l where l.first_payment_id = sp.id) as linked
       from public.subscription_payments sp where sp.id = $1 for update`, [line.subscriptionPaymentId]);
  const target = found.rows[0];
  if (!target) throw new ReconcileError('cobranca-inexistente');
  const projectId = await ownProject(ctx, target.project_id);
  await refuseIfAlreadyProven(ctx, 'subscription_payment_id', line.subscriptionPaymentId!);
  sameAmount(target.amount_cents, line);
  const ownCharge = target.asaas_payment_id === ctx.paymentId;

  if (line.kind === 'existing') {
    if (!['legacy_paid', 'received', 'confirmed'].includes(target.status) || target.provider
      || !['manual', 'service'].includes(target.source)) throw new ReconcileError('baixa-invalida');
  } else {
    if (!['pending', 'overdue'].includes(target.status)) throw new ReconcileError('cobranca-nao-esta-em-aberto');
    if ((target.provider && !ownCharge) || target.mp_payment_id || (target.linked && !ownCharge))
      throw new ReconcileError('cobranca-emitida');
    await retireUnchosenMonthLinks(ctx, line.subscriptionPaymentId!);
    await ctx.db.query(`update public.subscription_payments set status = case when $4::boolean then 'received' else 'legacy_paid' end,
        source = case when $4::boolean then 'asaas' when client_service_id is null then 'manual' else source end,
        paid_at = $2::date::timestamptz, received_at = $2::date::timestamptz, paid_by = $3,
        payment_date = $2::date, client_payment_date = $2::date, billing_type = 'PIX', updated_at = now()
      where id = $1`, [line.subscriptionPaymentId, ctx.paidOn, ctx.userId, ownCharge]);
    return { projectId, subscriptionPaymentId: line.subscriptionPaymentId, undo: { prevStatus: target.status } };
  }
  return { projectId, subscriptionPaymentId: line.subscriptionPaymentId };
};

/** Competência de mensalidade ainda não registrada; opcionalmente reajusta o valor. */
const newMonth: LineHandler = async (ctx, line) => {
  const found = await ctx.db.query<{ project_id: string; due_day: number; managed: boolean }>(
    `select ps.project_id, ps.due_day, (ps.asaas_subscription_id is not null or exists (
       select 1 from public.finance_subscription_links l where l.subscription_id = ps.id
          and l.method = 'card' and l.revoked_at is null)) as managed
       from public.project_subscriptions ps where ps.id = $1 for update`, [line.subscriptionId ?? null]);
  const subscription = found.rows[0];
  if (!subscription || !line.competence) throw new ReconcileError('mensalidade-invalida');
  const projectId = await ownProject(ctx, subscription.project_id);

  let undo: LineOutcome['undo'];
  if (line.updateSubscription) {
    // Mensalidade cobrada automaticamente no provedor muda pela gestão dela.
    if (subscription.managed) throw new ReconcileError('mensalidade-gerenciada-no-provedor');
    const before = await ctx.db.query<{ amount_cents: number; service_name: string; monthly_fee_cents: number }>(
      `select ps.amount_cents, ps.service_name, p.monthly_fee_cents from public.project_subscriptions ps
         join public.projects p on p.id = ps.project_id where ps.id = $1`, [line.subscriptionId]);
    undo = { subscriptionBefore: { id: line.subscriptionId!, amountCents: Number(before.rows[0]!.amount_cents),
      serviceName: before.rows[0]!.service_name ?? '', monthlyFeeCents: Number(before.rows[0]!.monthly_fee_cents) } };
    await ctx.db.query(`update public.project_subscriptions set amount_cents = $2,
        service_name = coalesce(nullif($3, ''), service_name) where id = $1`,
    [line.subscriptionId, line.amountCents, line.subscriptionDescription ?? '']);
    await ctx.db.query('update public.projects set monthly_fee_cents = $2 where id = $1', [projectId, line.amountCents]);
  }
  const competence = `${line.competence}-01`;
  const busy = await ctx.db.query(`select 1 from public.subscription_payments
    where project_id = $1 and client_service_id is null and competence = $2::date and status <> 'cancelled'`,
  [projectId, competence]);
  if (busy.rows[0]) throw new ReconcileError('competencia-ocupada');
  const inserted = await ctx.db.query<{ id: string }>(
    `insert into public.subscription_payments
       (project_id, subscription_id, competence, amount_cents, due_date, status, paid_at, paid_by,
        received_at, source, payment_date, client_payment_date, billing_type)
     values ($1, $2, $3::date, $4,
       ($3::date + (least($5::int, extract(day from ($3::date + interval '1 month - 1 day'))::int) - 1)
         * interval '1 day')::date,
       'legacy_paid', $6::date::timestamptz, $7, $6::date::timestamptz, 'manual', $6::date, $6::date, 'PIX')
     returning id`,
    [projectId, line.subscriptionId, competence, line.amountCents, subscription.due_day, ctx.paidOn, ctx.userId]);
  return { projectId, subscriptionPaymentId: inserted.rows[0]!.id, undo };
};

/** Serviço recorrente novo; o período do Pix já fica pago e o próximo, agendado. */
const newService: LineHandler = async (ctx, line) => {
  const projectId = await ownProject(ctx, line.projectId);
  if (!line.serviceName || !line.frequency) throw new ReconcileError('servico-invalido');
  const service = await ctx.db.query<{ id: string }>(
    `insert into public.client_services (project_id, name, amount_cents, frequency, billing_type, due_day,
       next_due_date, status, started_at, ended_at, created_by, tracking_only)
     values ($1, $2, $3, $4, 'PIX', extract(day from $5::date)::int,
       ($5::date + case $4 when 'monthly' then interval '1 month' when 'quarterly' then interval '3 months'
         when 'semiannual' then interval '6 months' when 'annual' then interval '1 year' else interval '0' end)::date,
       case when $4 = 'once' then 'ended' else 'active' end, now(),
       case when $4 = 'once' then now() end, $6, true) returning id`,
    // Só acompanhamento: o próximo período aparece a receber, sem cobrança automática.
    [projectId, line.serviceName, line.amountCents, line.frequency, ctx.paidOn, ctx.userId]);
  const paid = await ctx.db.query<{ id: string }>(
    `insert into public.subscription_payments
       (project_id, client_service_id, competence, amount_cents, due_date, status, paid_at, paid_by,
        received_at, source, payment_date, client_payment_date, billing_type)
     values ($1, $2, date_trunc('month', $3::date)::date, $4, $3::date, 'legacy_paid', $3::date::timestamptz, $5,
       $3::date::timestamptz, 'service', $3::date, $3::date, 'PIX') returning id`,
    [projectId, service.rows[0]!.id, ctx.paidOn, line.amountCents, ctx.userId]);
  return { projectId, subscriptionPaymentId: paid.rows[0]!.id, undo: { serviceId: service.rows[0]!.id } };
};

/** Receita avulsa de um projeto: conta pelo próprio pagamento externo. */
const other: LineHandler = async (ctx, line) => ({ projectId: await ownProject(ctx, line.projectId) });

/** Escolhe o tratador pelo tipo da linha e pelo registro que ela aponta. */
export function handlerFor(line: ReconcileLine): LineHandler {
  switch (line.kind) {
    case 'other':
    case 'credit':
    case 'ignored': return other;
    case 'created': return newMonth;
    case 'service': return newService;
    case 'existing':
    case 'settled':
      if (line.projectPaymentId) return projectPayment;
      if (line.subscriptionPaymentId) return subscriptionPayment;
  }
  throw new ReconcileError('linha-sem-cobranca');
}

/** Tipo gravado na alocação: o que define como o valor conta no recebido. */
export const allocationKind = (line: ReconcileLine) => (line.kind === 'service' ? 'created' : line.kind);
