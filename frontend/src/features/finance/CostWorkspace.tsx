import { useEffect, useRef, useState } from 'react';
import { fetchClients, fetchCosts, sumActiveCosts } from '../clients/clientsService';
import { CostList } from '../clients/CostList';
import { useToday } from '../dailies/hooks/useToday';
import { formatCurrencyFromCents as money } from '../panel/format';
import { subscribeRealtime } from '../../lib/api/events';
import type { ClientWithTotals, CostRow } from '../../lib/supabase/database.types';

export function CostWorkspace({ initialMonth, onMonth }: { initialMonth?: string; onMonth(month: string): void }) {
  const today = useToday();
  const [month, setMonth] = useState(initialMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(initialMonth) ? initialMonth : today.slice(0, 7));
  const accountsRef = useRef<ClientWithTotals[] | null>(null);
  const [scope, setScope] = useState('');
  const [clients, setClients] = useState<ClientWithTotals[] | null>(null);
  const [costs, setCosts] = useState<CostRow[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState(false);
  const reload = () => setRevision(n => n + 1);
  useEffect(() => subscribeRealtime(['costs'], reload), []);
  useEffect(() => {
    let active = true;
    setError(false);
    Promise.all([fetchCosts({ competence: month }), accountsRef.current ?? fetchClients()]).then(([rows, accounts]) => {
      if (active) { accountsRef.current = accounts; setCosts(rows); setClients(accounts); }
    }).catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [month, revision]);

  const filtered = costs?.filter(cost => !scope || (scope === 'general' ? !cost.client_id : cost.client_id === scope));
  const total = (rows: CostRow[]) => money(sumActiveCosts(rows));
  return <section className="cart-panel" aria-label="Custos por mês">
    <div className="finance-filters">
      <label>Mês<input type="month" value={month} onChange={e => {
        if (e.target.value) { setMonth(e.target.value); onMonth(e.target.value); setCosts(null); }
      }} /></label>
      <label>Exibir<select value={scope} onChange={e => setScope(e.target.value)}>
        <option value="">Todos os custos</option><option value="general">Somente da empresa</option>
        {clients?.map(client => <option key={client.id} value={client.id}>{client.name}</option>)}
      </select></label>
    </div>
    {error && <p role="alert">Falha ao atualizar custos. <button className="panel-btn" onClick={reload}>Tentar novamente</button></p>}
    {!error && !costs && <p role="status">Consultando custos…</p>}
    {!error && costs && clients && filtered && <>
      <div className="finance-admin__status">
        <div><span>Total do mês</span><strong>{total(costs)}</strong></div>
        <div><span>Empresa</span><strong>{total(costs.filter(c => !c.client_id))}</strong></div>
        <div><span>Clientes</span><strong>{total(costs.filter(c => c.client_id))}</strong></div>
      </div>
      <CostList costs={filtered} clients={clients} defaultClientId={scope && scope !== 'general' ? scope : null}
        projectId={null} competence={month} defaultIncurredOn={today.startsWith(month) ? today : month + '-01'}
        onChanged={reload} totalLabel="Total da seleção" emptyMessage="Nenhum custo para esta seleção." />
    </>}
  </section>;
}
