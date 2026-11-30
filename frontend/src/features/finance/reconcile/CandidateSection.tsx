import { formatCurrencyFromCents } from '../../panel/format';
import type { Candidate } from './model';

/** Lista de cobranças existentes que o pagamento pode explicar, marcáveis. */
export function CandidateSection({ title, candidates, selected, onToggle }: {
  title: string; candidates: Candidate[]; selected: Set<string>; onToggle(key: string): void;
}) {
  if (!candidates.length) return null;
  return <fieldset style={{ display: 'grid', gap: 6, border: 0, padding: 0 }}>
    <legend style={{ fontWeight: 600, marginBottom: 4 }}>{title}</legend>
    {candidates.map((c) => <label key={c.key}
      style={{ display: 'flex', gap: 8, alignItems: 'flex-start', opacity: c.blocked ? 0.6 : 1 }}>
      <input type="checkbox" checked={selected.has(c.key)} disabled={Boolean(c.blocked)} onChange={() => onToggle(c.key)} />
      <span>{c.label} · <strong>{formatCurrencyFromCents(c.amount)}</strong>
        <small style={{ display: 'block', color: 'var(--panel-text-dim)' }}>{c.blocked ?? c.detail}</small></span>
    </label>)}
  </fieldset>;
}
