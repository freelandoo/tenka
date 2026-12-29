import { usePanelConfirm } from '../panel/usePanelConfirm';
import { useState } from 'react';
import { changeSubscriptionMethod } from './financeService';

export function SubscriptionMethodChange({ projectId, method, nextDueDate, pending, pendingError, onChanged }: {
  projectId: string; method: 'pix' | 'card'; nextDueDate: string;
  pending?: boolean; pendingError?: string | null; onChanged(): void;
}) {
  const { ask, question } = usePanelConfirm('Trocar forma de pagamento?', 'Confirmar troca');
  const [open, setOpen] = useState(false);
  const [dueDate, setDueDate] = useState(nextDueDate);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [url, setUrl] = useState('');
  const target = method === 'card' ? 'pix' : 'card';
  const label = target === 'pix' ? 'Pix' : 'cartão de crédito automático';
  async function submit() {
    if (!await ask(`Trocar para ${label} a partir de ${dueDate.split('-').reverse().join('/')}? A cobrança automática anterior será encerrada. Uma situação incerta bloqueará a nova cobrança para revisão.`)) return;
    setBusy(true); setError('');
    try {
      const result = await changeSubscriptionMethod(projectId, { method: target, dueDate, reason });
      setUrl(result.url);
      onChanged();
    } catch (caught) {
      const code = caught instanceof Error ? caught.message : '';
      const messages: Record<string, string> = {
        'resolva-cobrancas-existentes': 'Há uma cobrança ou competência já registrada. Resolva os pagamentos em aberto e escolha a primeira competência livre.',
        'vencimento-deve-ser-futuro': 'Escolha um vencimento futuro, a partir da próxima competência do contrato.',
        'operacao-financeira-em-andamento': 'Existe uma emissão em andamento. Aguarde a conclusão antes da troca.',
        'troca-exige-revisao': 'A troca ficou em revisão. As próximas emissões estão suspensas. Confira a pendência antes de verificar novamente.',
        'troca-em-andamento': 'A verificação já está em andamento.',
      };
      setError(messages[code] ?? 'Não foi possível trocar o método. Confira a situação da mensalidade.');
      onChanged();
    } finally { setBusy(false); }
  }
  return <div>
      {question}
    {pending && <p role="alert">Troca em revisão. Próximas cobranças suspensas.{pendingError ? ` ${pendingError}` : ''}</p>}
    {!open && <button type="button" className="panel-btn" onClick={() => setOpen(true)}>
      {pending ? 'Verificar troca novamente' : `Trocar para ${label}`}</button>}
    {open && <div className="subscription-confirm__impact">
      <p>A troca vale para as próximas competências. Pague ou resolva cobranças já emitidas antes de continuar. Pix para apenas um mês do cartão exige revisão da equipe.</p>
      <label className="panel-field">Primeiro vencimento no novo método
        <input className="panel-input" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
      <label className="panel-field">Motivo
        <input className="panel-input" value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} /></label>
      <button type="button" className="panel-btn" disabled={busy || reason.trim().length < 3 || !dueDate}
        onClick={() => void submit()}>{busy ? 'Verificando…' : `Confirmar troca para ${label}`}</button>
      {error && <p role="alert">{error}</p>}
      {url && <p>Novo link: <a href={url} target="_blank" rel="noreferrer">Abrir mensalidade</a></p>}
    </div>}
  </div>;
}
