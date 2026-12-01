import { formatCurrencyFromCents, parseCurrencyToCents } from '../../panel/format';
import type { ReconcileContext } from '../financeService';
import { type Extra, FREQUENCIES, type Frequency } from './model';

type Project = ReconcileContext['projects'][number];

/** Uma linha nova (mensalidade, serviço recorrente ou avulso) e seus campos. */
export function ExtraLineEditor({ extra, context, projects, onChange, onRemove }: {
  extra: Extra; context: ReconcileContext; projects: Project[];
  onChange(change: Partial<Extra>): void; onRemove(): void;
}) {
  const amount = <label className="panel-field">Valor
    <input className="panel-input" value={extra.amount} inputMode="decimal" style={{ maxWidth: 120 }}
      onChange={(ev) => onChange({ amount: ev.target.value })} /></label>;
  const project = projects.length > 1 && <label className="panel-field">Projeto
    <select className="panel-select" value={extra.projectId} onChange={(ev) => onChange({ projectId: ev.target.value })}>
      <option value="">Escolher…</option>
      {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select></label>;

  return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end',
    paddingBottom: 8, borderBottom: '1px solid var(--panel-border)' }}>
    {extra.type === 'month' && <MonthFields extra={extra} context={context} onChange={onChange} amount={amount} />}
    {extra.type === 'service' && <>
      <label className="panel-field">Serviço recorrente
        <input className="panel-input" value={extra.name} placeholder="Ex.: Domínio" autoFocus
          onChange={(ev) => onChange({ name: ev.target.value })} /></label>
      <label className="panel-field">Repete
        <select className="panel-select" value={extra.frequency}
          onChange={(ev) => onChange({ frequency: ev.target.value as Frequency })}>
          {Object.entries(FREQUENCIES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
      {amount}{project}
    </>}
    {extra.type === 'other' && <>
      <label className="panel-field">Avulso
        <input className="panel-input" value={extra.note} placeholder="O que foi pago" onChange={(ev) => onChange({ note: ev.target.value })} /></label>
      {amount}{project}
    </>}
    <button type="button" className="panel-btn panel-btn--ghost" onClick={onRemove}>Remover</button>
  </div>;
}

/** Mensalidade: competência e valor; valor diferente pode virar o novo valor dela. */
function MonthFields({ extra, context, onChange, amount }: {
  extra: Extract<Extra, { type: 'month' }>; context: ReconcileContext;
  onChange(change: Partial<Extra>): void; amount: React.ReactNode;
}) {
  const subscription = context.subscriptions.find((s) => s.id === extra.subscriptionId);
  const changed = subscription && (parseCurrencyToCents(extra.amount) ?? 0) !== subscription.amount_cents;
  return <>
    {context.subscriptions.length > 1 && <label className="panel-field">Mensalidade
      <select className="panel-select" value={extra.subscriptionId} onChange={(ev) => {
        const next = context.subscriptions.find((s) => s.id === ev.target.value);
        onChange({ subscriptionId: ev.target.value, projectId: next?.project_id ?? '', description: next?.service_name ?? '' });
      }}>
        {context.subscriptions.map((s) => <option key={s.id} value={s.id}>
          {s.project_name} · {formatCurrencyFromCents(s.amount_cents)}/mês</option>)}
      </select></label>}
    <label className="panel-field">Competência
      <input className="panel-input" type="month" value={extra.competence} onChange={(ev) => onChange({ competence: ev.target.value })} /></label>
    {amount}
    {changed && (subscription.managed
      ? <small>Valor diferente do cadastrado. Para mudar a mensalidade, use a gestão dela (cobrança automática no provedor).</small>
      : <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <input type="checkbox" checked={extra.update} onChange={(ev) => onChange({ update: ev.target.checked })} />
        Passar a mensalidade para {extra.amount} daqui pra frente</label>)}
    {changed && extra.update && !subscription.managed && <label className="panel-field">Descrição da mensalidade
      <input className="panel-input" value={extra.description} placeholder="Ex.: Hospedagem + Google Meu Negócio"
        onChange={(ev) => onChange({ description: ev.target.value })} /></label>}
  </>;
}
