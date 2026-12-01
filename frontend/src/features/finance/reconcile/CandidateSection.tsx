import { formatCurrencyFromCents, parseCurrencyToCents } from '../../panel/format';
import type { Candidate } from './model';

/**
 * Lista de cobranças existentes que o pagamento pode explicar, marcáveis.
 * Etapa a quitar aceita valor pago menor: o saldo vira etapa nova em aberto.
 */
export function CandidateSection({ title, candidates, selected, onToggle, amounts = {}, onAmount }: {
  title: string; candidates: Candidate[]; selected: Set<string>; onToggle(key: string): void;
  amounts?: Record<string, number>; onAmount?(key: string, cents: number | null): void;
}) {
  if (!candidates.length) return null;
  return <fieldset style={{ display: 'grid', gap: 8, border: 0, padding: 0 }}>
    <legend style={{ fontWeight: 600, marginBottom: 4 }}>{title}</legend>
    {candidates.map((c) => {
      const paid = amounts[c.key] ?? c.amount;
      const partial = onAmount && c.partialAllowed && selected.has(c.key);
      return <div key={c.key} style={{ display: 'grid', gap: 4, opacity: c.blocked ? 0.6 : 1 }}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={selected.has(c.key)} disabled={Boolean(c.blocked)} onChange={() => onToggle(c.key)} />
          <span>{c.label} · <strong>{formatCurrencyFromCents(c.amount)}</strong>
            <small style={{ display: 'block', color: 'var(--panel-text-dim)' }}>{c.blocked ?? c.detail}</small></span>
        </label>
        {partial && <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginLeft: 24 }}>
          <label className="panel-field" style={{ margin: 0 }}>Valor pago desta etapa
            <input className="panel-input" style={{ maxWidth: 120 }} inputMode="decimal"
              defaultValue={formatCurrencyFromCents(paid)}
              onChange={(e) => {
                const cents = parseCurrencyToCents(e.target.value);
                onAmount(c.key, cents && cents < c.amount ? cents : null);
              }} /></label>
          {paid < c.amount && <small>Saldo de {formatCurrencyFromCents(c.amount - paid)} fica em aberto como nova etapa.</small>}
        </div>}
      </div>;
    })}
  </fieldset>;
}
