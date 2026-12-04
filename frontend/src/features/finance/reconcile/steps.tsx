import { useState } from 'react';
import { formatCurrencyFromCents, formatDate } from '../../panel/format';
import { CandidateSection } from './CandidateSection';
import { ExtraLineEditor } from './ExtraLineEditor';
import { FREQUENCIES, type Frequency, monthLabel } from './model';
import type { ReconcileState } from './useReconcile';

const isStage = (key: string) => key.startsWith('os:') || key.startsWith('ps:');
const card = { display: 'grid', gap: 4, padding: '10px 12px', border: '1px solid var(--panel-border)', borderRadius: 10 } as const;

/** Etapa 1: de qual projeto estamos falando. Mostra o que já existe antes de criar outro. */
export function ProjectStep({ r, onCreateProject }: { r: ReconcileState; onCreateProject(): void }) {
  if (!r.activeProjects.length) return <div className="finance-warning" role="alert">
    Este cliente ainda não tem projeto. Ao criar, informe o valor total: a entrada paga por este pagamento e o restante em aberto já ficam registrados.
    <div><button type="button" className="panel-btn" onClick={onCreateProject}>Criar projeto</button></div>
  </div>;
  return <div style={{ display: 'grid', gap: 10 }}>
    <p>Este cliente já tem {r.activeProjects.length === 1 ? 'um projeto' : `${r.activeProjects.length} projetos`}. A qual deles este pagamento se refere?</p>
    {r.activeProjects.map((p) => <button key={p.id} type="button" onClick={() => r.chooseProject(p.id)}
      style={{ ...card, textAlign: 'left', cursor: 'pointer',
        borderColor: p.id === r.projectId ? 'var(--panel-accent)' : 'var(--panel-border)', background: 'transparent' }}>
      <strong>{p.name}</strong>
      <small>Valor {formatCurrencyFromCents(p.value_cents)}
        {p.without_stages ? ' · ainda sem etapas'
          : ` · pago ${formatCurrencyFromCents(p.paid_cents)} · em aberto ${formatCurrencyFromCents(p.open_cents)}`}</small>
    </button>)}
    <details>
      <summary style={{ cursor: 'pointer', color: 'var(--panel-text-dim)' }}>É de um trabalho novo?</summary>
      <p style={{ margin: '8px 0' }}>Crie outro projeto só se este pagamento não for de nenhum dos projetos acima.</p>
      <button type="button" className="panel-btn panel-btn--ghost" onClick={onCreateProject}>Criar novo projeto</button>
    </details>
  </div>;
}

/** Etapa 2: etapas do projeto que este pagamento quitou (ou já registradas à mão). */
export function ChargesStep({ r }: { r: ReconcileState }) {
  const stages = r.projectCandidates.filter((c) => isStage(c.key));
  const project = r.project;
  return <div style={{ display: 'grid', gap: 12 }}>
    {project?.without_stages && project.value_cents > 0 && <div style={card}>
      <span><strong>{project.name}</strong> vale {formatCurrencyFromCents(project.value_cents)} e ainda não tem etapas.</span>
      {r.value > project.value_cents && <fieldset style={{ display: 'grid', gap: 6 }}>
        <legend>Diferença de {formatCurrencyFromCents(r.value - project.value_cents)}</legend>
        <label><input type="radio" name="plan-surplus" checked={r.surplusDecision === 'credit'} onChange={() => r.setSurplusDecision('credit')} /> Crédito futuro (sem abatimento automático)</label>
        <label><input type="radio" name="plan-surplus" checked={r.surplusDecision === 'ignored'} onChange={() => r.setSurplusDecision('ignored')} /> Desconsiderar diferença</label>
      </fieldset>}
      <button type="button" className="panel-btn" disabled={r.busy || (r.value > project.value_cents && !r.surplusDecision)} onClick={() => void r.startPlan(project.id)}>
        Registrar entrada de {formatCurrencyFromCents(Math.min(r.value, project.value_cents))} paga
        {project.value_cents > r.value ? ` + ${formatCurrencyFromCents(project.value_cents - r.value)} em aberto` : ''}</button>
    </div>}
    <CandidateSection title="Etapas a quitar com este pagamento" candidates={stages.filter((c) => c.kind === 'settled')}
      selected={r.selected} onToggle={r.toggle} amounts={r.amounts} onAmount={r.setAmount}
      remainders={r.remainders} onRemainder={r.setRemainder} />
    <CandidateSection title="Etapas já registradas como pagas (este pagamento vira o comprovante)"
      candidates={stages.filter((c) => c.kind === 'existing')} selected={r.selected} onToggle={r.toggle} />
    {!stages.length && !project?.without_stages && <p className="cart-panel__hint">Nenhuma etapa em aberto neste projeto.</p>}
  </div>;
}

/** Etapa 3: mensalidade e serviços recorrentes do mês do pagamento. */
export function RecurringStep({ r }: { r: ReconcileState }) {
  const context = r.context!;
  const months = r.projectCandidates.filter((c) => !isStage(c.key));
  const subscription = context.subscriptions.find((s) => s.project_id === r.projectId);
  const monthExtra = r.extras.find((e) => e.type === 'month' && e.competence === r.month);
  const monthRegistered = months.some((c) => c.label.endsWith(r.month));
  const services = context.services.filter((s) => s.project_id === r.projectId);
  // A mensalidade do mês marcada aparece numa linha só; os campos só abrem
  // para ajustar valor/mês ou para lançar outro mês.
  const [editingMonth, setEditingMonth] = useState(false);
  const editors = (type: 'month' | 'service') => r.extras.filter((e) => e.type === type
    && !(e.id === monthExtra?.id && !editingMonth)).map((extra) =>
    <ExtraLineEditor key={extra.id} extra={extra} context={context} projects={r.project ? [r.project] : []}
      onChange={(change) => r.patchExtra(extra.id, change)} onRemove={() => r.removeExtra(extra.id)} />);

  return <div style={{ display: 'grid', gap: 14 }}>
    <CandidateSection title="Mensalidades e serviços já lançados" candidates={months} selected={r.selected} onToggle={r.toggle} />

    {subscription && !monthRegistered && <div style={card}>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <input type="checkbox" checked={Boolean(monthExtra)} onChange={(ev) => {
          if (ev.target.checked) r.addExtra('month', { amount: formatCurrencyFromCents(subscription.amount_cents),
            competence: r.month, subscriptionId: subscription.id });
          else if (monthExtra) r.removeExtra(monthExtra.id);
        }} />
        <span>Este pagamento inclui a mensalidade de <strong>{monthLabel(r.month)}</strong>
          {' '}· {monthExtra ? monthExtra.amount : formatCurrencyFromCents(subscription.amount_cents)}
          {subscription.service_name ? ` · ${subscription.service_name}` : ''}</span>
      </label>
      {monthExtra && !editingMonth && <button type="button" className="panel-link" style={{ justifySelf: 'start' }}
        onClick={() => setEditingMonth(true)}>ajustar valor ou mês</button>}
    </div>}
    {editors('month')}
    {subscription && !monthExtra && <div><button type="button" className="panel-link"
      onClick={() => { setEditingMonth(true); r.addExtra('month', { subscriptionId: subscription.id,
        amount: formatCurrencyFromCents(subscription.amount_cents) }); }}>lançar mensalidade de outro mês</button></div>}

    <fieldset style={{ display: 'grid', gap: 6, border: 0, padding: 0 }}>
      <legend style={{ fontWeight: 600, marginBottom: 4 }}>Serviços recorrentes</legend>
      {services.length ? services.map((s) => <small key={s.id}>
        {s.name} · {formatCurrencyFromCents(s.amount_cents)} {FREQUENCIES[s.frequency as Frequency]?.toLowerCase() ?? s.frequency}
        {' '}· próximo vencimento {formatDate(s.next_due_date)}</small>)
        : <small style={{ color: 'var(--panel-text-dim)' }}>Nenhum serviço recorrente cadastrado neste projeto.</small>}
      {editors('service')}
      <div><button type="button" className="panel-btn panel-btn--ghost" onClick={() => r.addExtra('service')}>
        + Serviço recorrente novo (ex.: domínio)</button></div>
    </fieldset>
  </div>;
}

/** Etapa 4: o que vai ser registrado, e o que fazer com o que sobrar. */
export function ReviewStep({ r }: { r: ReconcileState }) {
  const context = r.context!;
  const chosen = r.projectCandidates.filter((c) => r.selected.has(c.key));
  const describe = (e: (typeof r.extras)[number]) => e.type === 'month' ? `Mensalidade ${monthLabel(e.competence)}${e.update ? ' (novo valor)' : ''}`
    : e.type === 'service' ? `Serviço novo: ${e.name || 'sem nome'}` : `Avulso${e.note ? `: ${e.note}` : ''}`;
  return <div style={{ display: 'grid', gap: 10 }}>
    <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }}>
      {chosen.map((c) => <li key={c.key}>{c.label} · <strong>{formatCurrencyFromCents(r.amounts[c.key] ?? c.amount)}</strong>
        {r.amounts[c.key] ? <small> (diferença de {formatCurrencyFromCents(c.amount - r.amounts[c.key]!)}: {
          r.remainders[c.key]?.mode === 'paid_before' ? 'já paga antes'
            : r.remainders[c.key]?.mode === 'waived' ? 'não será cobrada' : 'fica em aberto'})</small> : null}
        <small style={{ color: 'var(--panel-text-dim)' }}> ({c.kind === 'existing' ? 'já registrada' : 'quitar'})</small></li>)}
      {r.extras.filter((e) => e.type !== 'other').map((e) => <li key={e.id}>{describe(e)} · <strong>{e.amount}</strong></li>)}
      {!chosen.length && !r.extras.length && <li>Nada marcado ainda.</li>}
    </ul>
    {r.extras.filter((e) => e.type === 'other').map((extra) =>
      <ExtraLineEditor key={extra.id} extra={extra} context={context} projects={r.project ? [r.project] : []}
        onChange={(change) => r.patchExtra(extra.id, change)} onRemove={() => r.removeExtra(extra.id)} />)}
    {r.remaining > 0 && <fieldset style={{ ...card, gap: 8 }}>
      <legend>Diferença de {formatCurrencyFromCents(r.remaining)}</legend>
      <label><input type="radio" name="surplus" checked={r.surplusDecision === 'credit'} onChange={() => r.setSurplusDecision('credit')} /> Guardar como crédito para cobrança futura (sem abatimento automático)</label>
      <label><input type="radio" name="surplus" checked={r.surplusDecision === 'ignored'} onChange={() => r.setSurplusDecision('ignored')} /> Desconsiderar diferença (não criar receita avulsa)</label>
    </fieldset>}
    {r.remaining < 0 && <p className="finance-warning">O que foi marcado passa do valor recebido. Volte e desmarque ou ajuste os valores.</p>}
  </div>;
}
