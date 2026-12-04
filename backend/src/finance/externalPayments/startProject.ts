import { type Db, type ReconcileLine, ReconcileError, RECEIVED_SQL } from './model';
import { reconcileExternalPayment } from './reconcile';

/**
 * Projeto criado a partir de um Pix: o plano nasce com o que já foi pago.
 * Entrada = o valor do Pix (até o valor do projeto), já quitada por ele;
 * Restante = o que falta, em aberto e sem vencimento (nada é emitido sozinho).
 * Se o Pix passar do valor do projeto, a diferença exige decisão explícita.
 */
export async function startProjectFromExternalPayment(
  db: Db, paymentId: string, projectId: string, userId: string | null,
  surplusDecision?: 'credit' | 'ignored',
): Promise<{ paidCents: number; remainingCents: number }> {
  const found = await db.query<{ client_id: string | null; value_cents: number; payment_date: string }>(
    `select client_id, value_cents, coalesce(payment_date, due_date)::text as payment_date
       from public.asaas_external_payments where asaas_payment_id = $1 and resolution = 'pending'
        and provider_status in ${RECEIVED_SQL} for update`, [paymentId]);
  const external = found.rows[0];
  if (!external) throw new ReconcileError('ja-conciliado');
  // O operador escolheu o projeto (e o cliente dele) para este Pix: o pagador
  // identificado pelo CPF pode ser a pessoa, e o projeto, da empresa.
  const project = await db.query<{ value_cents: number; client_id: string | null }>(
    `select value_cents, client_id from public.projects where id = $1 for update`, [projectId]);
  if (!project.rows[0]?.client_id) throw new ReconcileError('projeto-sem-cliente');
  external.client_id = project.rows[0].client_id;
  await db.query(`update public.asaas_external_payments set client_id = $2, client_match = null
    where asaas_payment_id = $1`, [paymentId, external.client_id]);
  const existing = await db.query('select 1 from public.project_payments where project_id = $1 limit 1', [projectId]);
  if (existing.rows[0]) throw new ReconcileError('projeto-ja-tem-pagamentos');
  const pix = Number(external.value_cents);
  const total = Number(project.rows[0].value_cents);
  const paid = total > 0 ? Math.min(pix, total) : 0;
  const lines: ReconcileLine[] = [];
  if (paid > 0) {
    const entry = await db.query<{ id: string }>(
      `insert into public.project_payments (project_id, name, description, amount_cents, due_date, status, position, created_by, kind)
       values ($1, 'Entrada', $2, $3, null, 'pending', 1, $4, 'stage') returning id`,
      [projectId, `Paga por Pix em ${external.payment_date.split('-').reverse().join('/')}`, paid, userId]);
    lines.push({ kind: 'settled', projectPaymentId: entry.rows[0]!.id, amountCents: paid });
    if (total > paid) {
      await db.query(
        `insert into public.project_payments (project_id, name, description, amount_cents, due_date, status, position, created_by, kind)
         values ($1, 'Restante', '', $2, null, 'pending', 2, $3, 'stage')`, [projectId, total - paid, userId]);
    }
    await db.query(`update public.projects set financial_plan_status = 'active' where id = $1`, [projectId]);
  }
  if (pix > paid) {
    if (paid === 0) throw new ReconcileError('projeto-sem-valor');
    if (!surplusDecision) throw new ReconcileError('excedente-exige-decisao');
    lines.push({ kind: surplusDecision, projectId, amountCents: pix - paid });
  }
  await reconcileExternalPayment(db, paymentId, userId, { clientId: external.client_id, lines });
  return { paidCents: paid, remainingCents: Math.max(total - paid, 0) };
}
