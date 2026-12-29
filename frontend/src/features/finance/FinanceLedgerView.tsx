import { useEffect, useRef, useState } from 'react';
import { useToday } from '../dailies/hooks/useToday';
import { formatCurrencyFromCents, formatDate } from '../panel/format';
import { subscribeRealtime } from '../../lib/api/events';
import { fetchFinanceLedger, type FinanceLedger } from './financeService';
import { UndoReconciliation } from './reconcile/UndoReconciliation';

const currentMonth = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit',
}).formatToParts(new Date());
const initialMonth = `${currentMonth.find((part) => part.type === 'year')!.value}-${currentMonth.find((part) => part.type === 'month')!.value}`;

const originNames = { project: 'Projeto', subscription: 'Mensalidade', store: 'Loja', consolidated: 'Cobrança consolidada', asaas_direct: 'Asaas direto' };
const statusNames = { paid: 'Pago', pending: 'Pendente', overdue: 'Em atraso',
  refunded: 'Estornado', unreconciled: 'A conciliar', other: 'Outro' };
const methodNames = { PIX: 'Pix', CREDIT_CARD: 'Cartão de crédito',
  DEBIT_CARD: 'Cartão de débito', BOLETO: 'Boleto' };

export function FinanceLedgerView() {
  const [month, setMonth] = useState(initialMonth);
  const [client, setClient] = useState('');
  const [origin, setOrigin] = useState('');
  const today = useToday();
  const [status, setStatus] = useState(() => {
    const filter = new URLSearchParams(window.location.search).get('status');
    return filter === 'receivable' || filter === 'paid' ? filter : '';
  });
  const [page, setPage] = useState(1);
  const [ledger, setLedger] = useState<FinanceLedger | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const request = useRef(0);

  useEffect(() => subscribeRealtime(
    ['store_charge_payments', 'project_payments', 'subscription_payments', 'costs'],
    () => setRevision((value) => value + 1),
  ), []);
  useEffect(() => {
    const id = ++request.current;
    setLoading(true);
    fetchFinanceLedger({ month, client: client || undefined, origin: origin || undefined,
      status: status || undefined, page }).then((result) => {
      if (id !== request.current) return;
      setLedger(result);
      setError(false);
    }).catch(() => {
      if (id !== request.current) return;
      setLedger(null);
      setError(true);
    }).finally(() => {
      if (id === request.current) setLoading(false);
    });
  }, [month, client, origin, status, page, revision]);

  const summary = ledger?.summary;
  return <section className="cart-panel" aria-label="Recebimentos e cobranças">
    <header className="cart-panel__head">
      <div>
        <h2 className="cart-panel__title">Recebimentos e cobranças</h2>
        <p>Totais gerais do mês: previsão pelo vencimento, recebimentos pela data do pagamento. Os filtros abaixo alteram apenas o histórico.</p>
      </div>
    </header>
    <div className="finance-filters">
      <label>Mês <input type="month" value={month} onChange={(event) => { setMonth(event.target.value); setPage(1); }} /></label>
      <label>Cliente <input type="search" value={client} placeholder="Buscar cliente"
        onChange={(event) => { setClient(event.target.value); setPage(1); }} /></label>
      <label>Origem <select value={origin} onChange={(event) => { setOrigin(event.target.value); setPage(1); }}>
        <option value="">Todas</option><option value="project">Projeto</option>
        <option value="subscription">Mensalidade</option><option value="store">Loja</option>
        <option value="consolidated">Cobrança consolidada</option>
        <option value="asaas_direct">Asaas direto</option>
      </select></label>
      <label>Status <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
        <option value="">Todos</option><option value="paid">Pago</option>
        <option value="receivable">A receber</option>
        <option value="pending">Pendente</option><option value="overdue">Em atraso</option>
        <option value="refunded">Estornado</option><option value="unreconciled">A conciliar</option>
      </select></label>
    </div>
    {summary && <div className="finance-admin__status">
      <div><span>Previsto no mês</span><strong>{formatCurrencyFromCents(summary.planned_cents)}</strong></div>
      <div><span>A receber</span><strong>{formatCurrencyFromCents(summary.receivable_cents)}</strong></div>
      <div><span>Recebido</span><strong>{formatCurrencyFromCents(summary.received_cents)}</strong>
        <small>Inclui {formatCurrencyFromCents(summary.store_received_cents)} da Loja</small>
        {summary.unreconciled_cents ? <small>+ {formatCurrencyFromCents(summary.unreconciled_cents)} recebido a conciliar (fora do total)</small> : null}</div>
      <div><span>Custos cadastrados no mês</span><strong>{formatCurrencyFromCents(summary.cost_cents)}</strong></div>
    </div>}
    {error && <p role="alert">Não foi possível consultar os pagamentos. <button type="button"
      className="panel-link" onClick={() => setRevision((value) => value + 1)}>Tentar novamente</button></p>}
    <div className="finance-table-wrap"><table className="finance-table">
      <thead><tr><th>Origem / descrição</th><th>Cliente</th><th>Vencimento</th><th>Pagamento</th>
        <th>Valor</th><th>Meio</th><th>Status</th></tr></thead>
      <tbody>{ledger?.rows.map((row) => <tr key={row.id}>
        <td><strong>{originNames[row.origin]} · {row.description}</strong>
          <small>{row.context_name}{row.archived_at ? ' · Arquivado' : ''}</small>
          {row.origin === 'asaas_direct' && row.status === 'paid' && <div><UndoReconciliation
            paymentId={row.id.replace(/^asaas:/, '')} amountCents={row.amount_cents}
            onDone={() => setRevision((value) => value + 1)} /></div>}</td>
        <td>{row.client_name || '—'}</td>
        <td>{row.due_date ? formatDate(row.due_date) : '—'}</td>
        <td>{row.paid_at ? new Date(row.paid_at).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—'}</td>
        <td>{formatCurrencyFromCents(row.amount_cents)}
          {row.status === 'paid' && row.net_cents !== row.amount_cents &&
            <small>Líquido: {formatCurrencyFromCents(row.net_cents)}</small>}</td>
        <td>{row.method ? methodNames[row.method] : 'Não identificado'}
          <small>{row.provider === 'asaas' ? 'Asaas' : row.provider === 'mercadopago' ? 'Mercado Pago' : 'Origem não identificada'}</small></td>
        <td><span className={`finance-badge finance-badge--${row.status}`}>{statusNames[row.status]}</span>
          {row.status === 'pending' && row.due_date && row.due_date < today &&
            <small>Prazo vencido. Confirme o pagamento antes de cobrar.</small>}</td>
      </tr>)}{!loading && !ledger?.rows.length && <tr><td colSpan={7}>Nenhum registro neste mês para os filtros.</td></tr>}</tbody>
    </table></div>
    <div className="finance-filters">
      <span>{loading ? 'Consultando…' : `${ledger?.total ?? 0} registro(s)`}</span>
      <button type="button" disabled={loading || page === 1} onClick={() => setPage((value) => value - 1)}>Anterior</button>
      <span>Página {page}</span>
      <button type="button" disabled={loading || !ledger || page * ledger.pageSize >= ledger.total}
        onClick={() => setPage((value) => value + 1)}>Próxima</button>
    </div>
  </section>;
}
