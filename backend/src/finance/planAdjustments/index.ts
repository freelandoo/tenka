import type { Db } from '../externalPayments/model';
import { type PlanStage, planValueAdjustment } from './adjustValue';

/**
 * Operações sobre o plano de pagamentos de um projeto que preservam o que já
 * aconteceu (pago ou emitido). Rodam na transação do chamador.
 */
export class PlanError extends Error {}

const ISSUED = `(pp.asaas_payment_id is not null or pp.mp_payment_id is not null or exists (
  select 1 from public.finance_project_payment_links l where l.project_payment_id = pp.id
     and l.revoked_at is null and l.method is not null))`;

async function nextPosition(db: Db, projectId: string): Promise<number> {
  const { rows } = await db.query<{ next: number }>(
    'select coalesce(max(position), 0) + 1 as next from public.project_payments where project_id = $1', [projectId]);
  return Number(rows[0]!.next);
}

async function addOpenStage(db: Db, projectId: string, name: string, amountCents: number, userId: string | null) {
  const { rows } = await db.query<{ id: string }>(
    `insert into public.project_payments (project_id, name, description, amount_cents, due_date, status, position, created_by, kind)
     values ($1, $2, '', $3, null, 'pending', $4, $5, 'stage') returning id`,
    [projectId, name, amountCents, await nextPosition(db, projectId), userId]);
  return rows[0]!.id;
}

/**
 * O que aconteceu com a diferença quando a etapa foi paga em parte:
 *   open        — falta pagar: vira etapa "Saldo de …" em aberto, sem vencimento;
 *   paid_before — já foi paga antes, fora deste pagamento: o saldo fica pago na data informada;
 *   waived      — não será cobrada: a etapa e o valor do projeto diminuem.
 */
export type Remainder = { mode: 'open' } | { mode: 'paid_before'; paidOn: string } | { mode: 'waived' };

/** O que a divisão mudou, para a conciliação poder ser desfeita depois. */
export interface SplitUndo { prevAmountCents: number; balanceStageId?: string; waivedCents?: number }

export async function splitStageForPartialPayment(
  db: Db, stageId: string, paidCents: number, userId: string | null, remainder: Remainder = { mode: 'open' },
): Promise<SplitUndo> {
  const { rows } = await db.query<{ project_id: string; name: string; amount_cents: number }>(
    'select project_id, name, amount_cents from public.project_payments where id = $1 for update', [stageId]);
  const stage = rows[0];
  if (!stage) throw new PlanError('cobranca-inexistente');
  const prevAmountCents = Number(stage.amount_cents);
  const balance = prevAmountCents - paidCents;
  if (paidCents <= 0 || balance < 0) throw new PlanError('valor-maior-que-a-etapa');
  if (balance === 0) return { prevAmountCents };
  await db.query('update public.project_payments set amount_cents = $2 where id = $1', [stageId, paidCents]);
  if (remainder.mode === 'waived') {
    await db.query('update public.projects set value_cents = greatest(value_cents - $2, 0) where id = $1',
      [stage.project_id, balance]);
    return { prevAmountCents, waivedCents: balance };
  }
  // "Saldo de Saldo de …" não ajuda ninguém: o saldo de um saldo continua sendo o saldo da etapa.
  const name = stage.name.startsWith('Saldo de ') ? stage.name : `Saldo de ${stage.name}`;
  const balanceStageId = await addOpenStage(db, stage.project_id, name, balance, userId);
  if (remainder.mode === 'paid_before') {
    await db.query(`update public.project_payments set status = 'paid', paid_at = $2::date::timestamptz,
        payment_date = $2::date where id = $1`, [balanceStageId, remainder.paidOn]);
  }
  return { prevAmountCents, balanceStageId };
}

/** Novo valor total do projeto; só as etapas em aberto locais se ajustam. */
export async function adjustProjectValue(
  db: Db, projectId: string, newTotalCents: number, userId: string | null,
): Promise<{ valueCents: number }> {
  const project = await db.query<{ value_cents: number; archive_requested_at: string | null }>(
    'select value_cents, archive_requested_at from public.projects where id = $1 for update', [projectId]);
  if (!project.rows[0]) throw new PlanError('projeto-inexistente');
  if (project.rows[0].archive_requested_at) throw new PlanError('projeto-em-arquivamento');
  const stages = await db.query<{ id: string; position: number; amount_cents: number; status: string; issued: boolean }>(
    `select pp.id, pp.position, pp.amount_cents, pp.status, ${ISSUED} as issued
       from public.project_payments pp where pp.project_id = $1 for update of pp`, [projectId]);
  const plan = planValueAdjustment(stages.rows.map((s): PlanStage => ({
    id: s.id, position: Number(s.position), amountCents: Number(s.amount_cents), status: s.status, issued: s.issued })),
  newTotalCents);
  if ('error' in plan) throw new PlanError(plan.error);

  for (const update of plan.updates) {
    await db.query('update public.project_payments set amount_cents = $2 where id = $1', [update.id, update.amountCents]);
  }
  if (plan.deletes.length) {
    await db.query('delete from public.project_payments where id = any($1::uuid[])', [plan.deletes]);
  }
  if (plan.createCents > 0) await addOpenStage(db, projectId, 'Saldo', plan.createCents, userId);
  await db.query('update public.projects set value_cents = $2 where id = $1', [projectId, newTotalCents]);
  // Rascunho salvo antes do ajuste ficaria com números velhos.
  await db.query('delete from public.project_payment_plan_drafts where project_id = $1', [projectId]);
  await db.query(
    `insert into public.project_activity (project_id, actor_id, action, metadata)
     values ($1, $2, 'plano_pagamentos_atualizado', $3::jsonb)`,
    [projectId, userId, JSON.stringify({ source: 'ajuste-de-valor', previousCents: Number(project.rows[0].value_cents),
      valueCents: newTotalCents, updated: plan.updates.length, removed: plan.deletes.length, createdCents: plan.createCents })]);
  return { valueCents: newTotalCents };
}

export { planValueAdjustment, type PlanStage } from './adjustValue';
