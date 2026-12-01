import { useState } from 'react';
import { formatCurrencyFromCents, parseCurrencyToCents } from '../../panel/format';
import { useToast } from '../../panel/ToastContext';
import { adjustProjectValue } from '../../finance/financeService';

const ERRORS: Record<string, string> = {
  'abaixo-do-pago': 'O novo valor é menor do que o que já foi pago.',
  'abaixo-do-emitido': 'O novo valor não cabe sem mexer em cobrança já emitida no Asaas ou no Mercado Pago. Cancele ou reemita essa cobrança antes.',
  'projeto-em-arquivamento': 'O projeto está sendo arquivado.',
};

/**
 * Corrige o valor total do projeto sem mexer no que já aconteceu: etapas pagas
 * e cobranças emitidas ficam iguais; a diferença sai ou entra nas etapas em aberto.
 */
export function AdjustProjectValue({ projectId, currentCents, onDone }: {
  projectId: string; currentCents: number; onDone(): void;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(formatCurrencyFromCents(currentCents));
  const [busy, setBusy] = useState(false);
  const cents = parseCurrencyToCents(value);

  if (!open) return <button type="button" className="panel-btn panel-btn--ghost" onClick={() => setOpen(true)}>
    Alterar valor do projeto</button>;
  return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
    <label className="panel-field">Novo valor total
      <input className="panel-input" value={value} inputMode="decimal" autoFocus onChange={(e) => setValue(e.target.value)} /></label>
    <small style={{ flexBasis: '100%', color: 'var(--panel-text-dim)' }}>
      Etapas pagas e cobranças já emitidas não mudam; a diferença é aplicada nas etapas em aberto, da última para a primeira.
      Um rascunho não salvo deste plano é descartado.</small>
    <button type="button" className="panel-btn" disabled={busy || cents === null || cents === currentCents} onClick={() => {
      setBusy(true);
      adjustProjectValue(projectId, cents!).then(() => {
        toast('success', `Valor do projeto alterado para ${formatCurrencyFromCents(cents!)}.`);
        onDone();
      }).catch((error: unknown) => toast('error', ERRORS[error instanceof Error ? error.message : '']
        ?? 'Não foi possível alterar o valor.')).finally(() => setBusy(false));
    }}>{busy ? 'Ajustando…' : 'Aplicar novo valor'}</button>
    <button type="button" className="panel-btn panel-btn--ghost" onClick={() => setOpen(false)}>Cancelar</button>
  </div>;
}
