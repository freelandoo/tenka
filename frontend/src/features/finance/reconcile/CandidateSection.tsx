import { formatCurrencyFromCents, parseCurrencyToCents } from '../../panel/format';
import type { Candidate } from './model';
import type { Remainder } from './useReconcile';

const REMAINDER_OPTIONS: Array<{ mode: Remainder['mode']; label: string }> = [
  { mode: 'open', label: 'Falta pagar: fica em aberto como nova etapa' },
  { mode: 'paid_before', label: 'Já foi pago antes, fora deste pagamento' },
  { mode: 'waived', label: 'Não será cobrado (desconto): reduz o valor do projeto' },
];

/**
 * Lista de cobranças existentes que o pagamento pode explicar, marcáveis.
 * Etapa a quitar aceita valor pago menor; o operador diz o que houve com a diferença.
 */
export function CandidateSection({ title, candidates, selected, onToggle, amounts = {}, onAmount, remainders = {}, onRemainder }: {
  title: string; candidates: Candidate[]; selected: Set<string>; onToggle(key: string): void;
  amounts?: Record<string, number>; onAmount?(key: string, cents: number | null): void;
  remainders?: Record<string, Remainder>; onRemainder?(key: string, remainder: Remainder): void;
}) {
  if (!candidates.length) return null;
  return <fieldset style={{ display: 'grid', gap: 8, border: 0, padding: 0 }}>
    <legend style={{ fontWeight: 600, marginBottom: 4 }}>{title}</legend>
    {candidates.map((c) => {
      const paid = amounts[c.key] ?? c.amount;
      const partial = onAmount && c.partialAllowed && selected.has(c.key);
      const remainder = remainders[c.key] ?? { mode: 'open' };
      return <div key={c.key} style={{ display: 'grid', gap: 4, opacity: c.blocked ? 0.6 : 1 }}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={selected.has(c.key)} disabled={Boolean(c.blocked)} onChange={() => onToggle(c.key)} />
          <span>{c.label} · <strong>{formatCurrencyFromCents(c.amount)}</strong>
            <small style={{ display: 'block', color: 'var(--panel-text-dim)' }}>{c.blocked ?? c.detail}</small></span>
        </label>
        {partial && <div style={{ display: 'grid', gap: 6, marginLeft: 24 }}>
          <label className="panel-field" style={{ margin: 0 }}>Valor pago desta etapa por este pagamento
            <input className="panel-input" style={{ maxWidth: 120 }} inputMode="decimal"
              defaultValue={formatCurrencyFromCents(paid)}
              onChange={(e) => {
                const cents = parseCurrencyToCents(e.target.value);
                onAmount(c.key, cents && cents < c.amount ? cents : null);
              }} /></label>
          {paid < c.amount && onRemainder && <fieldset style={{ display: 'grid', gap: 4, border: 0, padding: 0 }}>
            <legend style={{ fontSize: 13 }}>E os {formatCurrencyFromCents(c.amount - paid)} que faltam?</legend>
            {REMAINDER_OPTIONS.map((option) => <label key={option.mode} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              <input type="radio" name={`remainder-${c.key}`} checked={remainder.mode === option.mode}
                onChange={() => onRemainder(c.key, { mode: option.mode, paidOn: remainder.paidOn })} />
              {option.label}
            </label>)}
            {remainder.mode === 'paid_before' && <label className="panel-field" style={{ margin: 0 }}>Data em que foi pago
              <input className="panel-input" type="date" style={{ maxWidth: 170 }} value={remainder.paidOn ?? ''}
                onChange={(e) => onRemainder(c.key, { mode: 'paid_before', paidOn: e.target.value })} /></label>}
          </fieldset>}
        </div>}
      </div>;
    })}
  </fieldset>;
}
