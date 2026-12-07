import { z } from 'zod';

/**
 * Tipos e regras compartilhadas do pagamento recebido fora da Tenka
 * (Pix direto, cobrança manual e assinatura criada no Asaas).
 */

/** Conexão mínima usada pelas consultas: pool, cliente de transação ou PGlite. */
export type Db = { query: <R = Record<string, unknown>>(sql: string, values?: unknown[]) => Promise<{ rows: R[] }> };

/** Recusa de regra de negócio; a mensagem é o código devolvido à tela. */
export class ReconcileError extends Error {}

/** Status do Asaas que significam dinheiro recebido. */
export const RECEIVED_SQL = `('RECEIVED','CONFIRMED','RECEIVED_IN_CASH')`;

export const FREQUENCIES = ['once', 'monthly', 'quarterly', 'semiannual', 'annual'] as const;

/**
 * Uma linha da conciliação: o que parte do valor recebido explica.
 *   existing — comprova uma baixa que já estava registrada;
 *   settled  — quita etapa/mensalidade em aberto (ou etapa cancelada no Asaas);
 *   created  — registra competência de mensalidade (e pode reajustar o valor);
 *   service  — cria serviço recorrente com o período atual pago;
 *   other    — receita avulsa de um projeto.
 */
export const reconcileLine = z.object({
  kind: z.enum(['existing', 'settled', 'created', 'service', 'other', 'credit', 'ignored']),
  amountCents: z.number().int().positive(),
  note: z.string().trim().max(300).optional(),
  projectId: z.string().uuid().optional(),
  projectPaymentId: z.string().uuid().optional(),
  subscriptionPaymentId: z.string().uuid().optional(),
  subscriptionId: z.string().uuid().optional(),
  competence: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  /** Mensalidade: passa a valer este valor (e descrição) daqui pra frente. */
  updateSubscription: z.boolean().optional(),
  subscriptionDescription: z.string().trim().max(200).optional(),
  serviceName: z.string().trim().min(2).max(120).optional(),
  frequency: z.enum(FREQUENCIES).optional(),
  /** Etapa paga em parte: o que aconteceu com a diferença (padrão: fica em aberto). */
  remainder: z.enum(['open', 'paid_before', 'waived']).optional(),
  remainderPaidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const reconcileBody = z.object({
  clientId: z.string().uuid(),
  lines: z.array(reconcileLine).min(1).max(30),
});

export type ReconcileLine = z.infer<typeof reconcileLine>;
export type ReconcileBody = z.infer<typeof reconcileBody>;

/** Registro da Tenka que uma linha comprovou, quitou ou criou. */
export interface LineOutcome {
  projectId: string;
  projectPaymentId?: string;
  subscriptionPaymentId?: string;
  /** O que a linha mudou além do óbvio, para a conciliação poder ser desfeita. */
  undo?: UndoRecord;
}

/**
 * Registro do "antes" de uma linha. Guardado na alocação; conciliações antigas
 * (sem registro) têm o "antes" reconstruído com regras conservadoras.
 */
export interface UndoRecord {
  prevStatus?: string;
  prevAmountCents?: number;
  balanceStageId?: string;
  waivedCents?: number;
  serviceId?: string;
  subscriptionBefore?: { id: string; amountCents: number; serviceName: string; monthlyFeeCents: number };
  /** Link do cliente que a conciliação quitou (Pix direto); desfazer o encerra. */
  clientLinkId?: string;
}
