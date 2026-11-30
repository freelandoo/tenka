import { PanelOverlay } from '../../panel/PanelOverlay';
import { formatCurrencyFromCents, formatDate } from '../../panel/format';
import type { ExternalPayment } from '../financeService';
import { CandidateSection } from './CandidateSection';
import { ExtraLineEditor } from './ExtraLineEditor';
import { useReconcile } from './useReconcile';

/**
 * Conciliar um pagamento recebido fora da Tenka: marcar o que ele pagou entre
 * as cobranças do cliente e registrar o que ainda não estava cadastrado, até o
 * total fechar com o valor do Asaas (que não se altera).
 */
export function ReconcileDialog({ item, clientId, clientName, onClose, onDone, onCreateProject }: {
  item: ExternalPayment; clientId: string; clientName: string;
  onClose(): void; onDone(): void; onCreateProject(): void;
}) {
  const r = useReconcile(item, clientId, onDone);
  const { context, remaining } = r;

  return <PanelOverlay variant="modal" labelledBy="reconcile-title" onClose={onClose}>
    <div style={{ display: 'grid', gap: 14 }}>
      <header>
        <p className="panel-eyebrow">Conciliar recebimento · {clientName}</p>
        <h2 id="reconcile-title" style={{ fontSize: 18, fontWeight: 700 }}>
          {formatCurrencyFromCents(item.value_cents)} recebidos{item.payment_date ? ` em ${formatDate(item.payment_date)}` : ''}</h2>
        <small>Valor confirmado pelo Asaas. Marque o que este pagamento cobriu e registre o que ainda não estava cadastrado.</small>
      </header>

      {!context ? <p>{r.error || 'Carregando o cliente…'}</p> : <>
        {r.activeProjects.length === 0 ? <div className="finance-warning" role="alert">
          Este cliente ainda não tem projeto. Ao criar, informe o valor total: a entrada paga por este pagamento e o restante em aberto já ficam registrados.
          <div><button type="button" className="panel-btn" onClick={onCreateProject}>Criar projeto</button></div>
        </div> : <div>
          <button type="button" className="panel-btn panel-btn--ghost" onClick={onCreateProject}>Novo projeto para este pagamento</button>
        </div>}

        {r.activeProjects.filter((p) => p.without_stages && p.value_cents > 0).map((p) => {
          const paid = Math.min(item.value_cents, p.value_cents);
          return <p key={p.id} className="cart-panel__hint">
            <strong>{p.name}</strong> vale {formatCurrencyFromCents(p.value_cents)} e ainda não tem etapas.{' '}
            <button type="button" className="panel-btn" disabled={r.busy} onClick={() => void r.startPlan(p.id)}>
              Entrada de {formatCurrencyFromCents(paid)} paga
              {p.value_cents > paid ? ` + ${formatCurrencyFromCents(p.value_cents - paid)} em aberto` : ''}</button>
          </p>;
        })}

        {r.suggestion.length > 0 && <p className="cart-panel__hint">
          Sugestão aplicada: {r.suggestion.length} item(ns) somam exatamente o valor recebido. Confira e concilie.</p>}

        <CandidateSection title="Cobranças do cliente (quitar com este pagamento)"
          candidates={r.candidates.filter((c) => c.kind === 'settled')} selected={r.selected} onToggle={r.toggle} />
        <CandidateSection title="Já registrado como pago (este pagamento vira o comprovante)"
          candidates={r.candidates.filter((c) => c.kind === 'existing')} selected={r.selected} onToggle={r.toggle} />

        {r.activeProjects.length > 0 && <fieldset style={{ display: 'grid', gap: 8, border: 0, padding: 0 }}>
          <legend style={{ fontWeight: 600, marginBottom: 4 }}>Registrar o que ainda não estava cadastrado</legend>
          {r.extras.map((extra) => <ExtraLineEditor key={extra.id} extra={extra} context={context}
            projects={r.activeProjects} onChange={(change) => r.patchExtra(extra.id, change)}
            onRemove={() => r.removeExtra(extra.id)} />)}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {context.subscriptions.length > 0 && <button type="button" className="panel-btn panel-btn--ghost" onClick={() => r.addExtra('month')}>+ Mensalidade</button>}
            <button type="button" className="panel-btn panel-btn--ghost" onClick={() => r.addExtra('service')}>+ Serviço recorrente</button>
            <button type="button" className="panel-btn panel-btn--ghost" onClick={() => r.addExtra('other')}>+ Avulso</button>
          </div>
        </fieldset>}

        <p role="status" style={{ padding: '8px 10px', borderRadius: 8,
          background: remaining === 0 ? 'color-mix(in srgb, #7bd7a0 12%, transparent)' : 'color-mix(in srgb, #f0b35d 12%, transparent)' }}>
          <strong>{remaining === 0 ? 'Valor fechado.' : remaining > 0 ? `Falta distribuir ${formatCurrencyFromCents(remaining)}`
            : `Passou ${formatCurrencyFromCents(-remaining)} do valor recebido`}</strong>
          {' '}· distribuído {formatCurrencyFromCents(r.total)} de {formatCurrencyFromCents(item.value_cents)}</p>
        {r.error && <p role="alert" className="finance-warning">{r.error}</p>}
        <footer style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button type="button" className="panel-btn panel-btn--ghost" onClick={onClose}>Fechar</button>
          <button type="button" className="panel-btn" disabled={r.busy || remaining !== 0 || r.lines.length === 0}
            onClick={() => void r.submit()}>{r.busy ? 'Conciliando…' : 'Conciliar'}</button>
        </footer>
      </>}
    </div>
  </PanelOverlay>;
}
