import type { ClientServiceLite } from '../../finance/financeService';
import type { SubscriptionPaymentRow } from '../../../lib/supabase/database.types';

/** Item do mês na lista de Mensalidades: o que foi lançado ou o que está previsto. */
export interface MonthItem {
  key: string;
  name: string;
  /** Frequência do serviço recorrente; mensalidade não tem. */
  frequency: string | null;
  amountCents: number;
  /** Cobrança lançada para o item na competência (paga, em aberto…), se houver. */
  payment: SubscriptionPaymentRow | null;
  /** Serviço ainda em rascunho (aguardando autorização). */
  draft?: boolean;
}

/**
 * Composição de um projeto numa competência. O que foi lançado vale mais que o
 * previsto: uma mensalidade inativa com pagamento registrado no mês aparece,
 * e o valor de cada item é o da cobrança lançada quando ela existe.
 */
export function monthComposition(input: {
  monthlyFeeCents: number;
  monthlyActive: boolean;
  monthlyName: string;
  services: ClientServiceLite[];
  payments: SubscriptionPaymentRow[];
}): MonthItem[] {
  const live = input.payments.filter((p) => p.status !== 'cancelled');
  const items: MonthItem[] = [];
  const monthly = live.find((p) => !p.client_service_id);
  if (monthly || (input.monthlyActive && input.monthlyFeeCents > 0)) {
    items.push({ key: 'monthly', name: monthly?.item_name || input.monthlyName, frequency: null,
      amountCents: monthly ? Number(monthly.amount_cents) : input.monthlyFeeCents, payment: monthly ?? null });
  }
  const seen = new Set<string>();
  for (const payment of live.filter((p) => p.client_service_id)) {
    seen.add(payment.client_service_id!);
    items.push({ key: `service:${payment.client_service_id}`, name: payment.item_name || 'Serviço recorrente',
      frequency: payment.item_frequency ?? null, amountCents: Number(payment.amount_cents), payment });
  }
  for (const service of input.services) {
    if (service.id && seen.has(service.id)) continue;
    items.push({ key: `service:${service.id ?? service.name}`, name: service.name || 'Serviço recorrente',
      frequency: service.frequency, amountCents: Number(service.amount_cents), payment: null,
      draft: service.status === 'draft' });
  }
  return items;
}

export const monthTotal = (items: MonthItem[]) => items.reduce((sum, item) => sum + item.amountCents, 0);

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
