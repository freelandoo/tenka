import { useEffect, useRef, useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { ReminderGroup } from '../services/dailiesService';

interface DailyGroupConfirmProps {
  /** Grupos de cliente da seleção que ainda não foram confirmados. */
  clientGroups: ReminderGroup[];
  /** Total de grupos quando a seleção é "todos": exige digitar o número. */
  allCount: number | null;
  preview: string;
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}

/** Confirmação antes de mandar aviso para cliente ou para todos os grupos. */
export function DailyGroupConfirm({ clientGroups, allCount, preview, busy, onCancel, onConfirm }: DailyGroupConfirmProps) {
  const [typed, setTyped] = useState('');
  const ready = allCount === null || typed.trim() === String(allCount);
  const box = useRef<HTMLDivElement>(null);
  // Aparece no fim de um formulário longo: traz para a vista e põe o foco nele.
  useEffect(() => {
    box.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    box.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div ref={box} tabIndex={-1} className="daily-confirm" role="alertdialog" aria-labelledby="daily-confirm-title">
      <h3 id="daily-confirm-title">Confirmar avisos em grupo</h3>
      {clientGroups.length > 0 && (
        <>
          <p>Estes grupos são de cliente. O cliente vai ver o aviso:</p>
          <ul className="daily-confirm__list">
            {clientGroups.map((g) => (
              <li key={g.jid}>
                <strong>{g.subject}</strong> · {g.client}
              </li>
            ))}
          </ul>
        </>
      )}
      {allCount !== null && (
        <label className="daily-confirm__typed">
          Você escolheu todos os {allCount} grupos. Digite {allCount} para confirmar:
          <input
            className="panel-input"
            inputMode="numeric"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-label={`Digite ${allCount} para confirmar`}
          />
        </label>
      )}
      <p className="panel-field__hint">Prévia da mensagem:</p>
      <pre className="daily-confirm__preview">{preview}</pre>
      <div className="daily-confirm__actions">
        <button type="button" className="panel-btn" onClick={onCancel} disabled={busy}>
          Voltar
        </button>
        <button type="button" className="panel-btn panel-btn--primary" onClick={onConfirm} disabled={busy || !ready}>
          {busy && <LoaderCircle size={15} aria-hidden="true" style={{ animation: 'panel-spin 900ms linear infinite' }} />}
          {clientGroups.length > 0 ? 'Sim, avisar o cliente também' : 'Sim, avisar todos os grupos'}
        </button>
      </div>
    </div>
  );
}
