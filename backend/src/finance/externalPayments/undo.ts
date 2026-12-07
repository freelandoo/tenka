import { type Db, ReconcileError, type UndoRecord } from './model';
import { undoLinkPaidOutside } from '../clientLinks/paidOutside';

interface Allocation {
  id: string;
  kind: 'existing' | 'settled' | 'created' | 'other' | 'credit' | 'ignored';
  project_id: string | null;
  project_payment_id: string | null;
  subscription_payment_id: string | null;
  amount_cents: number;
  created_at: string;
  undo: UndoRecord | null;
}

/** Etapa criada pela divisão (saldo) só volta para a etapa se ninguém mexeu nela. */
async function untouchedBalance(db: Db, stageId: string): Promise<{ amount: number } | null> {
  const { rows } = await db.query<{ amount_cents: number; movable: boolean }>(
    `select pp.amount_cents,
            (pp.asaas_payment_id is null and pp.mp_payment_id is null
             and not exists (select 1 from public.external_payment_allocations a where a.project_payment_id = pp.id)
             and not exists (select 1 from public.finance_project_payment_links l where l.project_payment_id = pp.id
                              and l.revoked_at is null and l.method is not null)) as movable
       from public.project_payments pp where pp.id = $1 for update`, [stageId]);
  if (!rows[0]) return null;
  if (!rows[0].movable) throw new ReconcileError('saldo-ja-movimentado');
  return { amount: Number(rows[0].amount_cents) };
}

/** Conciliação antiga não guardou o saldo criado: é a etapa "Saldo de …" nascida junto. */
async function legacyBalanceStage(db: Db, stageId: string, createdAt: string): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `select b.id from public.project_payments b join public.project_payments s on s.id = $1
      where b.project_id = s.project_id and b.id <> s.id
        and (b.name = 'Saldo de ' || s.name or (s.name like 'Saldo de %' and b.name = s.name))
        and b.created_at between $2::timestamptz - interval '5 seconds' and $2::timestamptz + interval '5 seconds'
      limit 1`, [stageId, createdAt]);
  return rows[0]?.id ?? null;
}

async function undoProjectPayment(db: Db, allocation: Allocation): Promise<void> {
  const id = allocation.project_payment_id!;
  const { rows } = await db.query<{ status: string; amount_cents: number; provider_status: string | null; provider: boolean }>(
    `select status, amount_cents, provider_status, (asaas_payment_id is not null or mp_payment_id is not null) as provider
       from public.project_payments where id = $1 for update`, [id]);
  const stage = rows[0];
  if (!stage) return;
  if (stage.status !== 'paid' || stage.provider) throw new ReconcileError('etapa-ja-movimentada');
  const undo = allocation.undo ?? {};
  const prevStatus = undo.prevStatus ?? (stage.provider_status === 'CANCELLED_PAID_LOCALLY' ? 'cancelled' : 'pending');
  let amount = undo.prevAmountCents ?? Number(stage.amount_cents);
  const balanceId = undo.balanceStageId ?? (allocation.undo ? null : await legacyBalanceStage(db, id, allocation.created_at));
  if (balanceId) {
    const balance = await untouchedBalance(db, balanceId);
    if (balance) {
      if (undo.prevAmountCents === undefined) amount += balance.amount;
      await db.query('delete from public.project_payments where id = $1', [balanceId]);
    }
  }
  if (undo.waivedCents) {
    await db.query('update public.projects set value_cents = value_cents + $2 where id = $1',
      [allocation.project_id, undo.waivedCents]);
  }
  await db.query(`update public.project_payments set status = $2, amount_cents = $3, paid_at = null,
      payment_date = null, provider_status = case when $2 = 'cancelled' then 'DELETED' else null end
    where id = $1`, [id, prevStatus, amount]);
}

async function undoSubscriptionPayment(db: Db, allocation: Allocation): Promise<void> {
  const id = allocation.subscription_payment_id!;
  const { rows } = await db.query<{ status: string; amount_cents: number; source: string; client_service_id: string | null; provider: boolean; linked: boolean; proven: boolean; changed_after: boolean }>(
    `select status, amount_cents, source, client_service_id,
       updated_at > $2::timestamptz as changed_after,
       (asaas_payment_id is not null or mp_payment_id is not null) as provider,
       exists (select 1 from public.finance_subscription_links l where l.first_payment_id = subscription_payments.id) as linked,
       (exists (select 1 from public.external_payment_allocations a where a.subscription_payment_id = subscription_payments.id)
        or exists (select 1 from public.external_credit_applications ca where ca.subscription_payment_id = subscription_payments.id)) as proven
       from public.subscription_payments where id = $1 for update`, [id, allocation.created_at]);
  const payment = rows[0];
  if (!payment) return;
  if (payment.provider || payment.linked || payment.proven || payment.changed_after || payment.status !== 'legacy_paid'
    || Number(payment.amount_cents) !== Number(allocation.amount_cents)
    || !['manual', 'service'].includes(payment.source)) throw new ReconcileError('mensalidade-ja-movimentada');
  if (allocation.kind === 'settled') {
    await db.query(`update public.subscription_payments set status = $2, paid_at = null, received_at = null,
        paid_by = null, payment_date = null, client_payment_date = null, updated_at = now() where id = $1`,
    [id, allocation.undo?.prevStatus ?? 'pending']);
    return;
  }
  // created: a competência (e o serviço, se nasceu aqui) deixa de existir.
  await db.query('delete from public.subscription_payments where id = $1', [id]);
  const serviceId = allocation.undo?.serviceId ?? payment.client_service_id;
  if (serviceId) {
    await db.query(`delete from public.client_services cs where cs.id = $1
      and not exists (select 1 from public.subscription_payments sp where sp.client_service_id = cs.id)`, [serviceId]);
  }
  const before = allocation.undo?.subscriptionBefore;
  if (before) {
    await db.query('update public.project_subscriptions set amount_cents = $2, service_name = $3 where id = $1',
      [before.id, before.amountCents, before.serviceName]);
    await db.query('update public.projects set monthly_fee_cents = $2 where id = $1',
      [allocation.project_id, before.monthlyFeeCents]);
  }
}

/**
 * Desfaz a conciliação de um pagamento externo: cada registro volta ao estado
 * de antes, na ordem inversa, e o pagamento volta para "a conciliar". Recusa
 * se algo já mudou depois (saldo cobrado, etapa emitida, outro comprovante).
 */
export async function undoReconciliation(db: Db, paymentId: string, userId: string | null): Promise<void> {
  const found = await db.query<{ resolution: string }>(
    'select resolution from public.asaas_external_payments where asaas_payment_id = $1 for update', [paymentId]);
  if (found.rows[0]?.resolution !== 'linked') throw new ReconcileError('nao-conciliado');
  const used = await db.query(`select 1 from public.external_credit_applications ca
    join public.external_payment_allocations a on a.id = ca.credit_allocation_id
    where a.asaas_payment_id = $1 limit 1`, [paymentId]);
  if (used.rows[0]) throw new ReconcileError('credito-ja-aplicado');
  const allocations = await db.query<Allocation>(
    `select id, kind, project_id, project_payment_id, subscription_payment_id, amount_cents,
            created_at::text, undo
       from public.external_payment_allocations where asaas_payment_id = $1 order by created_at desc, id desc`,
    [paymentId]);
  for (const allocation of allocations.rows) {
    // Solta a alocação primeiro: o saldo de uma etapa pode ser conferido como "sem comprovante".
    await db.query('delete from public.external_payment_allocations where id = $1', [allocation.id]);
    if (allocation.kind === 'existing' || allocation.kind === 'other' || allocation.kind === 'credit' || allocation.kind === 'ignored') continue;
    if (allocation.project_payment_id) await undoProjectPayment(db, allocation);
    else if (allocation.subscription_payment_id) await undoSubscriptionPayment(db, allocation);
    if (allocation.undo?.clientLinkId) await undoLinkPaidOutside(db, allocation.undo.clientLinkId, userId);
  }
  await db.query(`update public.asaas_external_payments set resolution = 'pending', project_id = null,
      resolved_by = null, resolved_at = null, resolution_note = null, updated_at = now()
    where asaas_payment_id = $1`, [paymentId]);
  for (const projectId of new Set(allocations.rows.map((a) => a.project_id).filter(Boolean))) {
    await db.query(`insert into public.project_activity (project_id, actor_id, action, metadata)
        values ($1, $2, 'conciliacao_desfeita', $3::jsonb)`,
    [projectId, userId, JSON.stringify({ asaasPaymentId: paymentId })]);
  }
}


/** Reverse one credit use before the source reconciliation can be undone. */
export async function undoCreditApplication(db: Db, id: string, userId: string | null): Promise<void> {
  const result = await db.query<Allocation>(`select ca.id, 'settled' as kind, a.project_id,
      ca.project_payment_id, ca.subscription_payment_id, ca.amount_cents,
      ca.created_at::text as created_at, ca.undo
    from public.external_credit_applications ca
    join public.external_payment_allocations a on a.id = ca.credit_allocation_id
    where ca.id = $1 for update of ca`, [id]);
  const application = result.rows[0];
  if (!application) throw new ReconcileError('aplicacao-inexistente');
  await db.query('delete from public.external_credit_applications where id = $1', [id]);
  if (application.project_payment_id) await undoProjectPayment(db, application);
  else await undoSubscriptionPayment(db, application);
  await db.query(`insert into public.project_activity (project_id, actor_id, action, metadata)
    values ($1, $2, 'credito_externo_aplicacao_desfeita', $3::jsonb)`,
  [application.project_id, userId, JSON.stringify({ applicationId: id, amountCents: application.amount_cents })]);
}
