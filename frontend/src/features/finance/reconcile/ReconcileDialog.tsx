import { gestaoV2 } from '../../panel/gestao';
import { useDraftClose } from '../../panel/useDraftClose';
import { PanelOverlay } from '../../panel/PanelOverlay';
import { formatCurrencyFromCents, formatDate } from '../../panel/format';
import type { ExternalPayment } from '../financeService';
import { monthLabel } from './model';
import { ChargesStep, ProjectStep, RecurringStep, ReviewStep } from './steps';
import { STEPS, useReconcile } from './useReconcile';

/**
 * Conciliar um pagamento recebido fora da Tenka, em etapas: projeto →
 * cobranças → mensalidade e serviços do mês → resumo. O valor vem do Asaas e
 * não muda; a barra embaixo mostra quanto já foi distribuído em todas as etapas.
 */
export function ReconcileDialog({ item, clientId, clientName, onClose, onDone, onCreateProject }: {
  item: ExternalPayment; clientId: string; clientName: string;
  onClose(): void; onDone(): void; onCreateProject(): void;
}) {
  const r = useReconcile(item, clientId, onDone);
  const { remaining, step } = r;
  const dirty = r.extras.length > 0 || !!r.surplusDecision || r.selected.size !== r.suggestion.length
    || r.suggestion.some(key => !r.selected.has(key)) || Object.keys(r.amounts).length > 0 || Object.keys(r.remainders).length > 0;
  const { requestClose, prompt } = useDraftClose(dirty, r.busy, onClose);
  const stepIndex = STEPS.findIndex((s) => s.id === step);

  return <><PanelOverlay variant={gestaoV2 ? 'drawer' : 'modal'} closeButton labelledBy="reconcile-title" onClose={requestClose}>
    <div style={{ display: 'grid', gap: 14 }}>
      <header>
        <p className="panel-eyebrow">Conciliar recebimento · {clientName}</p>
        <h2 id="reconcile-title" style={{ fontSize: 18, fontWeight: 700 }}>
          {formatCurrencyFromCents(item.value_cents)} recebidos{item.payment_date ? ` em ${formatDate(item.payment_date)}` : ''}</h2>
        <small>Valor confirmado pelo Asaas{r.month ? ` · referente a ${monthLabel(r.month)}` : ''}
          {r.project ? <> · projeto <strong>{r.project.name}</strong></> : ''}</small>
      </header>

      {!r.context ? <p>{r.error || 'Carregando o cliente…'}</p> : <>
        <nav aria-label="Etapas" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {STEPS.map((s, i) => <button key={s.id} type="button" className="view-tab" aria-current={s.id === step ? 'step' : undefined}
            aria-selected={s.id === step} disabled={r.busy || (i > 0 && !r.projectId)} onClick={() => r.goTo(s.id)}>
            {i + 1}. {s.label}</button>)}
        </nav>

        {step === 'project' && <ProjectStep r={r} onCreateProject={onCreateProject} />}
        {step === 'charges' && <ChargesStep r={r} />}
        {step === 'recurring' && <RecurringStep r={r} />}
        {step === 'review' && <ReviewStep r={r} />}

        <p role="status" style={{ margin: 0, padding: '8px 10px', borderRadius: 8,
          background: remaining === 0 ? 'color-mix(in srgb, #7bd7a0 12%, transparent)' : 'color-mix(in srgb, #f0b35d 12%, transparent)' }}>
          <strong>{remaining === 0 ? 'Valor fechado.' : r.canSubmit ? 'Diferença decidida; valor conciliável.' : remaining > 0 ? `Falta decidir sobre ${formatCurrencyFromCents(remaining)}`
            : `Passou ${formatCurrencyFromCents(-remaining)} do valor recebido`}</strong>
          {' '}· distribuído {formatCurrencyFromCents(r.total)} de {formatCurrencyFromCents(item.value_cents)}</p>
        {r.error && <p role="alert" className="finance-warning">{r.error}</p>}

        <footer className="draft-actions" style={{ display: 'flex', gap: 8, justifyContent: 'space-between' }}>
          <button type="button" className="panel-btn panel-btn--ghost" onClick={stepIndex > 0 ? r.back : requestClose} disabled={r.busy}>
            {stepIndex > 0 ? 'Voltar' : 'Fechar'}</button>
          <span style={{ display: 'flex', gap: 8 }}>
            {step !== 'review' && remaining === 0 && r.projectId && <button type="button" className="panel-btn panel-btn--ghost"
              onClick={() => r.goTo('review')}>Ir para o resumo</button>}
            {step === 'review'
              ? <button type="button" className="panel-btn panel-btn--primary" disabled={r.busy || !r.canSubmit || r.lines.length === 0}
                onClick={() => void r.submit()}>{r.busy ? 'Conciliando…' : 'Conciliar'}</button>
              : <button type="button" className="panel-btn panel-btn--primary" disabled={!r.projectId} onClick={r.next}>Continuar</button>}
          </span>
        </footer>
      </>}
    </div>
  </PanelOverlay>{prompt}</>;
}
