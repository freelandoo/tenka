import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { subscribeRealtime } from '../../lib/api/events';
import * as finance from './financeService';

/**
 * Aviso discreto no topo do Financeiro quando a integração com o Asaas tem
 * algo parado. Some sozinho quando a fila está saudável.
 */
export function FinanceQueueAlert() {
  const [queue, setQueue] = useState<finance.FinanceQueueHealth | null>(null);

  const load = useCallback(() => {
    finance.fetchFinanceQueue().then(setQueue).catch(() => setQueue(null));
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => subscribeRealtime(
    ['project_subscriptions', 'project_payments', 'subscription_payments'],
    () => load(),
  ), [load]);

  if (!queue || queue.level === 'ok') return null;

  return (
    <div className="finance-alert" role="status">
      <AlertTriangle size={18} aria-hidden="true" />
      <div className="finance-alert__body">
        <strong>Integração com o Asaas em acompanhamento</strong>
        <ul>{queue.reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
      </div>
    </div>
  );
}
