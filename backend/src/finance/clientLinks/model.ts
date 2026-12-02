import { z } from 'zod';

export type { Db } from '../externalPayments/model';

/** Recusa de regra do link de cobrança; a mensagem é o código devolvido à tela. */
export class ClientLinkError extends Error {}

/**
 * Chave de uma cobrança selecionável:
 *   pp:<id>              etapa de projeto em aberto;
 *   sp:<id>              mensalidade/serviço já lançado e em aberto;
 *   sub:<id>:<AAAA-MM>   mensalidade só acompanhada, ainda sem lançamento no mês;
 *   svc:<id>:<AAAA-MM>   serviço só acompanhado, ainda sem lançamento no período.
 */
export const itemKey = z.string().regex(/^(pp|sp):[0-9a-f-]{36}$|^(sub|svc):[0-9a-f-]{36}:\d{4}-\d{2}$/);

export const createLinkBody = z.object({
  clientId: z.string().uuid(),
  items: z.array(itemKey).min(1).max(30),
  /** Máximo de parcelas no Pix que o cliente pode escolher (1 = sem parcelamento). */
  maxInstallments: z.number().int().min(1).max(12).default(6),
  /** Etapas já pagas (ex.: sinal de entrada) para mostrar ao cliente. Só exibição. */
  paidItems: z.array(z.string().regex(/^pp:[0-9a-f-]{36}$/)).max(30).default([]),
});

export interface Candidate {
  key: string;
  projectId: string;
  projectName: string;
  kind: 'stage' | 'monthly' | 'service';
  description: string;
  amountCents: number;
  dueDate: string | null;
  /** Ainda não existe lançamento: é criado em aberto quando o link é gerado. */
  toCreate: boolean;
  /** Já está num link aberto sem escolha (data AAAA-MM-DD): ao gerar o novo, aquele é revogado. */
  inOpenLink?: string;
  /** Parcela de um Pix parcelado que o cliente já escolheu (em quantas vezes): não parcela de novo. */
  planInstallments?: number;
}

export const PAID_SUBSCRIPTION = ['confirmed', 'received', 'legacy_paid'];
