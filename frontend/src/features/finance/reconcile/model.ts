import { formatCurrencyFromCents, formatDate, parseCurrencyToCents } from '../../panel/format';
import type { ReconcileContext, ReconcileLine } from '../financeService';

/**
 * Regras puras da conciliação (sem React nem rede): montar as cobranças do
 * cliente, sugerir a combinação que fecha o valor e converter linhas novas.
 */

export const FREQUENCIES = {
  monthly: 'Mensal', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual', once: 'Uma vez',
} as const;
export type Frequency = keyof typeof FREQUENCIES;

/** Cobrança que já existe no cadastro e que este pagamento pode explicar. */
export interface Candidate {
  key: string;
  projectId: string;
  kind: 'existing' | 'settled';
  label: string;
  detail: string;
  amount: number;
  date: string | null;
  /** Motivo de não poder ser quitada aqui (cobrança emitida no provedor). */
  blocked?: string;
  /** Etapa a quitar que aceita pagamento parcial (o saldo vira etapa nova). */
  partialAllowed?: boolean;
  /** Provavelmente paga por outro pagamento: não entra na sugestão automática. */
  avoidSuggest?: boolean;
  line: ReconcileLine;
}

/** Linha nova: o que o pagamento cobriu e ainda não estava cadastrado. */
export type Extra = { id: number; amount: string; projectId: string } & (
  | { type: 'month'; subscriptionId: string; competence: string; update: boolean; description: string }
  | { type: 'service'; name: string; frequency: Frequency }
  | { type: 'other'; note: string });

const ISSUED = 'Emitida no provedor: dê baixa pela própria cobrança e concilie como já registrada.';

export function buildCandidates(context: ReconcileContext): Candidate[] {
  const open = (due: string | null) => `em aberto${due ? `, vence ${formatDate(due)}` : ''}`;
  const manual = (on: string | null) => `baixa manual em ${on ? formatDate(on) : '—'}`;
  return [
    ...context.openStages.map((r) => ({ key: `os:${r.id}`, projectId: r.project_id, kind: 'settled' as const, label: `${r.project_name} · ${r.name}`,
      detail: r.status !== 'cancelled' ? open(r.due_date) : r.matching_pix_date
        ? `cancelada no Asaas · há um Pix de ${formatCurrencyFromCents(r.amount_cents)} em ${formatDate(r.matching_pix_date)} nas Pendências: provavelmente é dele`
        : 'cancelada no Asaas: marcar como paga com este pagamento',
      amount: r.amount_cents, date: r.due_date, blocked: r.issued ? ISSUED : undefined,
      partialAllowed: !r.issued, avoidSuggest: Boolean(r.matching_pix_date),
      line: { kind: 'settled' as const, projectPaymentId: r.id, amountCents: r.amount_cents } })),
    ...context.openMonths.map((r) => ({ key: `om:${r.id}`, projectId: r.project_id, kind: 'settled' as const,
      label: `${r.project_name} · ${r.item_name} ${r.competence.slice(0, 7)}`, detail: open(r.due_date),
      amount: r.amount_cents, date: r.due_date, blocked: r.issued ? ISSUED : undefined,
      line: { kind: 'settled' as const, subscriptionPaymentId: r.id, amountCents: r.amount_cents } })),
    ...context.paidStages.map((r) => ({ key: `ps:${r.id}`, projectId: r.project_id, kind: 'existing' as const, label: `${r.project_name} · ${r.name}`,
      detail: manual(r.paid_on), amount: r.amount_cents, date: r.paid_on,
      line: { kind: 'existing' as const, projectPaymentId: r.id, amountCents: r.amount_cents } })),
    ...context.paidMonths.map((r) => ({ key: `ms:${r.id}`, projectId: r.project_id, kind: 'existing' as const,
      label: `${r.project_name} · ${r.item_name} ${r.competence.slice(0, 7)}`, detail: manual(r.paid_on),
      amount: r.amount_cents, date: r.paid_on,
      line: { kind: 'existing' as const, subscriptionPaymentId: r.id, amountCents: r.amount_cents } })),
  ];
}

const daysApart = (a: string | null, b: string | null) =>
  a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000 : Infinity;

/** Menor combinação de cobranças que fecha exatamente o valor (até 14 itens). */
export function suggest(candidates: Pick<Candidate, 'key' | 'amount' | 'blocked'>[], total: number): string[] {
  const pool = candidates.filter((c) => !c.blocked).slice(0, 14);
  let best: string[] | null = null;
  for (let mask = 1; mask < 1 << pool.length; mask += 1) {
    let sum = 0; const keys: string[] = [];
    pool.forEach((c, i) => { if (mask & (1 << i)) { sum += c.amount; keys.push(c.key); } });
    if (sum === total && (!best || keys.length < best.length)) best = keys;
  }
  return best ?? [];
}

/** Sugestão considera o que está em aberto e baixas manuais até 7 dias do pagamento. */
export function suggestFor(candidates: Candidate[], paidOn: string | null, total: number): string[] {
  return suggest(candidates.filter((c) => !c.avoidSuggest
    && (c.kind === 'settled' || daysApart(c.date, paidOn) <= 7)), total);
}

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto',
  'setembro', 'outubro', 'novembro', 'dezembro'];
/** "2026-11" → "novembro/2026": o operador pensa no mês, não na data. */
export const monthLabel = (competence: string) =>
  `${MONTHS[Number(competence.slice(5, 7)) - 1] ?? competence}/${competence.slice(0, 4)}`;

export function extraToLine(extra: Extra): ReconcileLine {
  const amountCents = parseCurrencyToCents(extra.amount) ?? 0;
  if (extra.type === 'month') return { kind: 'created', subscriptionId: extra.subscriptionId,
    competence: extra.competence, amountCents,
    ...(extra.update ? { updateSubscription: true, subscriptionDescription: extra.description } : {}) };
  if (extra.type === 'service') return { kind: 'service', projectId: extra.projectId, serviceName: extra.name,
    frequency: extra.frequency, amountCents };
  return { kind: 'other', projectId: extra.projectId, amountCents, note: extra.note || undefined };
}

let nextId = 1;
/** Linha nova já com o que falta distribuir, para não digitar valor à toa. */
export function newExtra(type: Extra['type'], remainingCents: number, context: ReconcileContext,
  defaultProject: string, paidOn: string | null): Extra | null {
  const base = { id: nextId++, amount: formatCurrencyFromCents(Math.max(remainingCents, 0)), projectId: defaultProject };
  if (type === 'month') {
    const subscription = context.subscriptions.find((s) => s.project_id === defaultProject) ?? context.subscriptions[0];
    if (!subscription) return null;
    return { ...base, type, subscriptionId: subscription.id, projectId: subscription.project_id,
      competence: (paidOn ?? '').slice(0, 7), update: false, description: subscription.service_name ?? '' };
  }
  if (type === 'service') return { ...base, type, name: '', frequency: 'annual' };
  return { ...base, type, note: '' };
}
