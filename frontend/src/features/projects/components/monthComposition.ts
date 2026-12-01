import { type ClientServiceLite, serviceCountsInCompetence } from '../../finance/financeService';
import type { SubscriptionPaymentRow } from '../../../lib/supabase/database.types';

/** Item recorrente de um projeto numa competência da lista de Mensalidades. */
export interface MonthItem {
  key: string;
  kind: 'monthly' | 'service';
  /** Id do serviço recorrente (para pausar/reativar); mensalidade não tem. */
  serviceId?: string;
  name: string;
  /** Frequência do serviço recorrente; mensalidade não tem. */
  frequency: string | null;
  amountCents: number;
  /** Cobrança lançada para o item na competência (paga, em aberto…), se houver. */
  payment: SubscriptionPaymentRow | null;
  /** Ativo (mensalidade ativa ou serviço ativo); pausado/inativo pode ser reativado. */
  active: boolean;
  /** Entra no valor do mês: vence nesta competência ou tem cobrança lançada nela. */
  dueThisMonth: boolean;
  /** Próxima competência em que vence ("2027-11"), quando não vence neste mês. */
  nextDue: string | null;
  /** Serviço ainda em rascunho (aguardando autorização). */
  draft?: boolean;
}

const INTERVAL: Record<string, number> = { once: 0, monthly: 1, quarterly: 3, semiannual: 6, annual: 12 };

/** Próxima competência (YYYY-MM) do serviço depois de `competence`. */
export function nextServiceMonth(service: ClientServiceLite, competence: string): string | null {
  const first = service.first_due_date.slice(0, 7);
  const step = INTERVAL[service.frequency] ?? 0;
  if (first > competence) return first;
  if (step === 0) return null;
  let [year, month] = first.split('-').map(Number) as [number, number];
  const key = () => `${year}-${String(month).padStart(2, '0')}`;
  while (key() <= competence) {
    month += step;
    while (month > 12) { month -= 12; year += 1; }
  }
  return key();
}

/**
 * Composição de um projeto numa competência. O que foi lançado vale mais que o
 * previsto; itens que não vencem no mês (domínio anual) aparecem para o
 * operador saber que existem, mas não entram no valor.
 */
export function monthComposition(input: {
  competence: string;
  monthlyFeeCents: number;
  monthlyActive: boolean;
  monthlyName: string;
  services: ClientServiceLite[];
  payments: SubscriptionPaymentRow[];
}): MonthItem[] {
  const live = input.payments.filter((p) => p.status !== 'cancelled');
  const items: MonthItem[] = [];
  const monthly = live.find((p) => !p.client_service_id);
  if (monthly || input.monthlyFeeCents > 0) {
    items.push({ key: 'monthly', kind: 'monthly', name: monthly?.item_name || input.monthlyName, frequency: null,
      amountCents: monthly ? Number(monthly.amount_cents) : input.monthlyFeeCents, payment: monthly ?? null,
      active: input.monthlyActive, dueThisMonth: Boolean(monthly) || input.monthlyActive, nextDue: null });
  }
  const byService = new Map(live.filter((p) => p.client_service_id).map((p) => [p.client_service_id!, p]));
  for (const service of input.services) {
    const payment = service.id ? byService.get(service.id) ?? null : null;
    if (service.id) byService.delete(service.id);
    const active = service.status !== 'paused';
    const due = Boolean(payment) || (active && serviceCountsInCompetence(service, input.competence));
    items.push({ key: `service:${service.id ?? service.name}`, kind: 'service', serviceId: service.id,
      name: service.name || 'Serviço recorrente', frequency: service.frequency,
      amountCents: payment ? Number(payment.amount_cents) : Number(service.amount_cents), payment, active,
      dueThisMonth: due, nextDue: due ? null : nextServiceMonth(service, input.competence), draft: service.status === 'draft' });
  }
  // Cobrança de serviço que não está mais na lista (encerrado/arquivado) continua aparecendo.
  for (const payment of byService.values()) {
    items.push({ key: `service:${payment.client_service_id}`, kind: 'service', name: payment.item_name || 'Serviço recorrente',
      frequency: payment.item_frequency ?? null, amountCents: Number(payment.amount_cents), payment,
      active: false, dueThisMonth: true, nextDue: null });
  }
  return items;
}

/** Valor do mês: só o que vence ou foi lançado nesta competência. */
export const monthTotal = (items: MonthItem[]) =>
  items.filter((item) => item.dueThisMonth).reduce((sum, item) => sum + item.amountCents, 0);

const PAID = ['confirmed', 'received', 'legacy_paid'];
const PAID_LABEL: Record<string, string> = { legacy_paid: 'Pago manual', received: 'Recebido', confirmed: 'Confirmado' };

/**
 * Status único da linha quando o mês tem várias cobranças (o detalhe de cada
 * uma fica na composição): todas pagas, quantas pagas ou "em aberto".
 */
export function monthStatus(payments: SubscriptionPaymentRow[]): { status: string; label: string } {
  const live = payments.filter((p) => p.status !== 'cancelled');
  const paid = live.filter((p) => PAID.includes(p.status));
  if (live.length && paid.length === live.length) {
    const same = new Set(paid.map((p) => p.status)).size === 1;
    return { status: paid[0]!.status, label: same ? PAID_LABEL[paid[0]!.status] ?? 'Pago' : 'Pago' };
  }
  if (paid.length) return { status: 'pending', label: `${paid.length} de ${live.length} pagas` };
  return { status: live.some((p) => p.status === 'overdue') ? 'overdue' : 'pending',
    label: live.some((p) => p.status === 'overdue') ? 'Em atraso' : 'Em aberto' };
}
