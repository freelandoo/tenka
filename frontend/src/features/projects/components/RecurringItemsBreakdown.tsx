import { formatCurrencyFromCents } from '../../panel/format';
import { monthLabel } from '../../finance/reconcile/model';
import type { MonthItem } from './monthComposition';

const FREQUENCY: Record<string, string> = {
  once: 'Uma vez', monthly: 'Mensal', quarterly: 'Trimestral', semiannual: 'Semestral', annual: 'Anual',
};

/**
 * Composição aberta de um projeto na lista de Mensalidades: cada item
 * recorrente com a situação neste mês e o próprio Ativar/Pausar, sem mexer nos
 * outros itens do projeto.
 */
export function RecurringItemsBreakdown({ label, items, paymentStatus, isAdmin, busy, onToggle, onManage }: {
  label: string; items: MonthItem[]; paymentStatus: Record<string, string>; isAdmin: boolean; busy: boolean;
  onToggle(item: MonthItem): void; onManage?(): void;
}) {
  return <ul className="fees__breakdown" aria-label={label}>
    {items.map((item) => {
      const situation = item.payment ? paymentStatus[item.payment.status] ?? item.payment.status
        : item.draft ? 'Aguardando autorização'
          : !item.active ? (item.kind === 'monthly' ? 'Inativa' : 'Pausado')
            : item.dueThisMonth ? 'A receber' : item.nextDue ? `Não vence neste mês · próximo em ${monthLabel(item.nextDue)}` : 'Encerrado';
      return <li key={item.key} style={{ opacity: item.dueThisMonth ? 1 : 0.6 }}>
        <span>
          <strong>{item.name}</strong>
          <small>{item.frequency ? FREQUENCY[item.frequency] ?? item.frequency : 'Mensal'} · {situation}</small>
        </span>
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <strong>{formatCurrencyFromCents(item.amountCents)}</strong>
          {isAdmin && (item.kind === 'monthly' || item.serviceId) && !item.draft && <button type="button"
            className={`costs__toggle${item.active ? ' is-on' : ''}`} disabled={busy}
            aria-label={`${item.active ? 'Pausar' : 'Ativar'} ${item.name}`}
            onClick={() => onToggle(item)}>{item.active ? 'Ativa' : 'Inativa'}</button>}
          {isAdmin && item.kind === 'monthly' && onManage && <button type="button" className="panel-link"
            onClick={onManage}>Gerenciar</button>}
        </span>
      </li>;
    })}
  </ul>;
}
