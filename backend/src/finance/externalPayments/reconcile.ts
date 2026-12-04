import { allocationKind, handlerFor, type LineContext } from './lineHandlers';
import { type Db, type ReconcileBody, ReconcileError, RECEIVED_SQL } from './model';

/**
 * Grava a divisão do pagamento externo entre os registros que ele explica.
 * Roda dentro da transação do chamador: qualquer linha inválida desfaz tudo.
 * Cada linha é resolvida pelo seu tratador (lineHandlers) e vira uma alocação;
 * o recebido conta cada valor uma vez, pelo registro ou pela parte avulsa.
 */
export async function reconcileExternalPayment(
  db: Db, paymentId: string, userId: string | null, body: ReconcileBody,
): Promise<void> {
  const found = await db.query<{ value_cents: number; paid_on: string; resolution: string }>(
    `select value_cents, coalesce(payment_date, due_date)::text as paid_on, resolution
       from public.asaas_external_payments
      where asaas_payment_id = $1 and provider_status in ${RECEIVED_SQL} for update`, [paymentId]);
  const external = found.rows[0];
  if (!external) throw new ReconcileError('pagamento-nao-recebido');
  if (external.resolution !== 'pending') throw new ReconcileError('ja-conciliado');
  // O valor veio do Asaas e não muda: as linhas é que precisam fechar com ele.
  const total = body.lines.reduce((sum, line) => sum + line.amountCents, 0);
  if (total !== Number(external.value_cents)) throw new ReconcileError('valor-nao-fecha');
  const surplus = body.lines.filter((line) => line.kind === 'credit' || line.kind === 'ignored');
  if (surplus.length > 1 || (surplus.length && (body.lines.length < 2 || body.lines.at(-1) !== surplus[0])))
    throw new ReconcileError('excedente-invalido');

  const ctx: LineContext = { db, paymentId, userId, clientId: body.clientId, paidOn: external.paid_on };
  let firstProject: string | null = null;
  for (const line of body.lines) {
    const outcome = await handlerFor(line)(ctx, line);
    firstProject ??= outcome.projectId;
    await db.query(
      `insert into public.external_payment_allocations
         (asaas_payment_id, kind, project_payment_id, subscription_payment_id, project_id, amount_cents, note, created_by, undo)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)`,
      [paymentId, allocationKind(line), outcome.projectPaymentId ?? null, outcome.subscriptionPaymentId ?? null,
        outcome.projectId, line.amountCents, line.note ?? null, userId, outcome.undo ? JSON.stringify(outcome.undo) : null]);
  }
  await db.query(
    `update public.asaas_external_payments
        set resolution = 'linked', client_id = $2, project_id = $3, resolved_by = $4, resolved_at = now(),
            resolution_note = null, updated_at = now()
      where asaas_payment_id = $1`, [paymentId, body.clientId, firstProject, userId]);
}
