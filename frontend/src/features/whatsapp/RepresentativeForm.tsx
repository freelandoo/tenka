import { useState } from 'react';
import { LoaderCircle } from 'lucide-react';
import { isValidPhoneNumber } from '../panel/format';
import { useToast } from '../panel/ToastContext';
import { addRepresentative } from './whatsappService';

interface Props {
  clientId: string;
  /** Telefone já conhecido (pessoa do grupo): não aparece para edição. */
  phone?: string;
  initialName?: string;
  submitLabel?: string;
  onSaved(result: { id: string; linkedConversations: number }): void | Promise<void>;
  onCancel?(): void;
}

/**
 * Cadastro de representante: número que fala pelo cliente além do telefone do
 * cadastro. A partir dele a conversa e o grupo dessa pessoa contam como do
 * cliente no Atendimento e no Acompanhamento. Cobrança não usa este número.
 */
export function RepresentativeForm({ clientId, phone: fixedPhone, initialName = '', submitLabel = 'Salvar representante', onSaved, onCancel }: Props) {
  const { toast } = useToast();
  const [phone, setPhone] = useState('');
  const [name, setName] = useState(initialName);
  const [role, setRole] = useState('');
  const [busy, setBusy] = useState(false);
  const finalPhone = fixedPhone ?? phone;
  // Telefone do grupo vem com 55; o digitado é validado como DDD + número.
  const valid = fixedPhone ? true : isValidPhoneNumber(phone);

  const submit = async () => {
    setBusy(true);
    try {
      const result = await addRepresentative(clientId, { phone: finalPhone, name: name.trim(), role: role.trim() });
      await onSaved(result);
    } catch (e) {
      toast('error', e instanceof Error ? e.message : 'Não foi possível salvar o representante.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="rep-form" onSubmit={(event) => { event.preventDefault(); if (valid && !busy) void submit(); }}>
      {!fixedPhone && (
        <label className="panel-field">
          <span>WhatsApp (DDD + número)</span>
          <input className="panel-input" inputMode="tel" autoComplete="off" value={phone}
            placeholder="(11) 91234-5678" onChange={(event) => setPhone(event.target.value)} />
        </label>
      )}
      <div className="rep-form__row">
        <label className="panel-field">
          <span>Nome</span>
          <input className="panel-input" value={name} maxLength={120} placeholder="Ana Souza"
            onChange={(event) => setName(event.target.value)} />
        </label>
        <label className="panel-field">
          <span>Papel <small>(opcional)</small></span>
          <input className="panel-input" value={role} maxLength={60} placeholder="Dona, financeiro…"
            onChange={(event) => setRole(event.target.value)} />
        </label>
      </div>
      <div className="rep-form__actions">
        {onCancel && (
          <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy} onClick={onCancel}>
            Cancelar
          </button>
        )}
        <button type="submit" className="panel-btn panel-btn--primary panel-btn--sm" disabled={!valid || busy}>
          {busy && <LoaderCircle size={14} aria-hidden="true" style={{ animation: 'panel-spin 900ms linear infinite' }} />}
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
