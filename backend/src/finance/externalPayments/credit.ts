import { handlerFor, type LineContext } from './lineHandlers';
import { type Db, type ReconcileLine, ReconcileError, RECEIVED_SQL } from './model';

export async function listExternalCredits(db: Db) {
  const { rows } = await db.query(`select a.id, a.asaas_payment_id, a.project_id, e.client_id,
      c.name as client_name, p.name as project_name, a.amount_cents, e.provider_status, (e.provider_status in ${RECEIVED_SQL}) as available,
      (a.amount_cents - coalesce((select sum(ca.amount_cents) from public.external_credit_applications ca
        where ca.credit_allocation_id = a.id), 0))::bigint as remaining_cents
    from public.external_payment_allocations a
    join public.asaas_external_payments e on e.asaas_payment_id = a.asaas_payment_id
    join public.clients c on c.id = e.client_id
    join public.projects p on p.id = a.project_id
    where a.kind = 'credit' and e.resolution = 'linked'
    order by a.created_at desc`);
  const projects = [...new Set(rows.map((row) => String(row.project_id)))];
  const [stages, months, applications] = await Promise.all([
    db.query(`select pp.id, pp.project_id, pp.name as label, pp.amount_cents from public.project_payments pp
      where pp.project_id = any($1::uuid[]) and pp.status in ('pending','overdue')
        and pp.asaas_payment_id is null and pp.mp_payment_id is null
        and not exists (select 1 from public.finance_project_payment_links l where l.project_payment_id = pp.id
          and l.revoked_at is null and l.method is not null)
        and not exists (select 1 from public.external_payment_allocations a where a.project_payment_id = pp.id)
        and not exists (select 1 from public.external_credit_applications ca where ca.project_payment_id = pp.id)`, [projects]),
    db.query(`select sp.id, sp.project_id, coalesce(cs.name, nullif(ps.service_name, ''), 'Mensalidade') as label,
      sp.amount_cents from public.subscription_payments sp
      left join public.client_services cs on cs.id = sp.client_service_id
      left join public.project_subscriptions ps on ps.id = sp.subscription_id
      where sp.project_id = any($1::uuid[]) and sp.status in ('pending','overdue')
        and sp.asaas_payment_id is null and sp.mp_payment_id is null
        and not exists (select 1 from public.finance_subscription_links l where l.first_payment_id = sp.id)
        and not exists (select 1 from public.external_payment_allocations a where a.subscription_payment_id = sp.id)
        and not exists (select 1 from public.external_credit_applications ca where ca.subscription_payment_id = sp.id)`, [projects]),
    db.query(`select ca.id, ca.credit_allocation_id, ca.amount_cents, ca.created_at,
      coalesce(pp.name, cs.name, nullif(ps.service_name, ''), 'Mensalidade') as target_name
      from public.external_credit_applications ca
      join public.external_payment_allocations a on a.id = ca.credit_allocation_id
      left join public.project_payments pp on pp.id = ca.project_payment_id
      left join public.subscription_payments sp on sp.id = ca.subscription_payment_id
      left join public.client_services cs on cs.id = sp.client_service_id
      left join public.project_subscriptions ps on ps.id = sp.subscription_id
      where a.project_id = any($1::uuid[]) order by ca.created_at desc`, [projects]),
  ]);
  return { items: rows, targets: [
    ...stages.rows.map((row) => ({ ...row, kind: 'project' })),
    ...months.rows.map((row) => ({ ...row, kind: 'subscription' })),
  ], applications: applications.rows };
}

/** Apply already-received money only on an explicit operator request. */
export async function applyExternalCredit(db: Db, allocationId: string, userId: string | null,
  target: { projectPaymentId?: string; subscriptionPaymentId?: string; amountCents: number }): Promise<void> {
  if (!!target.projectPaymentId === !!target.subscriptionPaymentId || !Number.isSafeInteger(target.amountCents)
    || target.amountCents <= 0) throw new ReconcileError('aplicacao-invalida');
  const result = await db.query<{ asaas_payment_id: string; project_id: string; client_id: string;
    amount_cents: number; paid_on: string }>(`select a.asaas_payment_id, a.project_id, e.client_id,
      a.amount_cents, coalesce(e.payment_date, e.due_date)::text as paid_on
    from public.external_payment_allocations a
    join public.asaas_external_payments e on e.asaas_payment_id = a.asaas_payment_id
    where a.id = $1 and a.kind = 'credit' and e.resolution = 'linked'
      and e.provider_status in ${RECEIVED_SQL}
      for update of a, e`, [allocationId]);
  const source = result.rows[0];
  if (!source) throw new ReconcileError('credito-inexistente');
  const spent = await db.query<{ total: number }>(`select coalesce(sum(amount_cents), 0)::bigint as total
    from public.external_credit_applications where credit_allocation_id = $1`, [allocationId]);
  if (target.amountCents > Number(source.amount_cents) - Number(spent.rows[0]!.total))
    throw new ReconcileError('credito-insuficiente');
  const id = target.projectPaymentId ?? target.subscriptionPaymentId!;
  const table = target.projectPaymentId ? 'project_payments' : 'subscription_payments';
  const targetCheck = await db.query<{ project_id: string; amount_cents: number }>(
    `select p.project_id, p.amount_cents from public.${table} p join public.projects pr on pr.id = p.project_id
      where p.id = $1 and pr.client_id = $2 for update of p`, [id, source.client_id]);
  const charge = targetCheck.rows[0];
  if (!charge || charge.project_id !== source.project_id) throw new ReconcileError('cobranca-de-outro-projeto');
  if (target.subscriptionPaymentId && target.amountCents !== Number(charge.amount_cents))
    throw new ReconcileError('valor-diferente-da-cobranca');
  const linked = await db.query(`select 1 from public.external_payment_allocations
    where ${target.projectPaymentId ? 'project_payment_id' : 'subscription_payment_id'} = $1`, [id]);
  if (linked.rows[0]) throw new ReconcileError('cobranca-ja-comprovada');
  const line: ReconcileLine = { kind: 'settled', amountCents: target.amountCents,
    ...(target.projectPaymentId ? { projectPaymentId: id } : { subscriptionPaymentId: id }) };
  const ctx: LineContext = { db, paymentId: source.asaas_payment_id, userId,
    clientId: source.client_id, paidOn: source.paid_on };
  const outcome = await handlerFor(line)(ctx, line);
  await db.query(`insert into public.external_credit_applications
      (credit_allocation_id, project_payment_id, subscription_payment_id, amount_cents, undo, created_by)
      values ($1, $2, $3, $4, $5::jsonb, $6)`,
    [allocationId, target.projectPaymentId ?? null, target.subscriptionPaymentId ?? null,
      target.amountCents, JSON.stringify(outcome.undo ?? {}), userId]);
  await db.query(`insert into public.project_activity (project_id, actor_id, action, metadata)
    values ($1, $2, 'credito_externo_aplicado', $3::jsonb)`, [source.project_id, userId,
    JSON.stringify({ allocationId, targetId: id, amountCents: target.amountCents })]);
}
