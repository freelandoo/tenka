import { useState } from 'react';
import { Copy, Mail, MessageCircle } from 'lucide-react';
import { useToast } from '../panel/ToastContext';
import { WhatsappAction, type CollectionHandlers } from './CollectionActions';
import type { CollectionEntry } from './collectionsService';

const textBox = {
  whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 14, margin: 0, padding: 12,
  borderRadius: 10, background: 'var(--panel-surface-2, rgba(127,127,127,.08))', overflowWrap: 'anywhere',
} as const;

/**
 * Mensagem da cobrança dentro do drawer do cliente: WhatsApp (copiar ou abrir
 * pelo wa.me) e e-mail semi-automático (copiar destinatário, assunto e corpo;
 * "Enviei por e-mail"). Nada é enviado sozinho.
 */
export function MessagePanel({ entry, busy, handlers }: {
  entry: CollectionEntry; busy: boolean; handlers: CollectionHandlers;
}) {
  const { toast } = useToast();
  const [channel, setChannel] = useState<'whatsapp' | 'email'>('whatsapp');
  const copy = (text: string, what: string) => void navigator.clipboard.writeText(text)
    .then(() => toast('success', `${what} copiado.`)).catch(() => toast('error', 'Não foi possível copiar.'));

  return <div style={{ display: 'grid', gap: 12 }}>
    <div className="view-tabs" role="tablist" aria-label="Canal da cobrança">
      <button type="button" role="tab" className="view-tab" aria-selected={channel === 'whatsapp'}
        onClick={() => setChannel('whatsapp')}><MessageCircle size={15} aria-hidden="true" />WhatsApp</button>
      <button type="button" role="tab" className="view-tab" aria-selected={channel === 'email'}
        onClick={() => setChannel('email')}><Mail size={15} aria-hidden="true" />E-mail</button>
    </div>

    {channel === 'whatsapp' ? <>
      <pre style={textBox}>{entry.message}</pre>
      <small className="cart-panel__hint">Texto fixo da etapa. Para ajustar, edite no WhatsApp antes de enviar.</small>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="panel-btn panel-btn--sm" onClick={() => handlers.onCopy(entry)}>
          <Copy size={14} aria-hidden="true" /> Copiar mensagem
        </button>
        <WhatsappAction entry={entry} busy={busy} handlers={handlers} />
      </div>
    </> : <>
      <div className="email-field">
        <span>Para</span>
        <strong>{entry.email || 'Cliente sem e-mail no cadastro'}</strong>
        {entry.email && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
          onClick={() => copy(entry.email, 'E-mail')}><Copy size={13} aria-hidden="true" /> Copiar</button>}
      </div>
      <div className="email-field">
        <span>Assunto</span>
        <strong>{entry.emailSubject}</strong>
        <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
          onClick={() => copy(entry.emailSubject, 'Assunto')}><Copy size={13} aria-hidden="true" /> Copiar</button>
      </div>
      <pre style={textBox}>{entry.emailBody}</pre>
      <small className="cart-panel__hint">
        Copie assunto e corpo no seu e-mail{entry.invoiceCount || entry.requiresInvoice ? ' e anexe a nota fiscal' : ''}.
        Depois de enviar, marque aqui para ficar no histórico.
      </small>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="panel-btn panel-btn--sm" onClick={() => copy(entry.emailBody, 'Corpo do e-mail')}>
          <Copy size={14} aria-hidden="true" /> Copiar corpo
        </button>
        <button type="button" className="panel-btn panel-btn--primary panel-btn--sm" disabled={busy || entry.sentVia === 'email'}
          onClick={() => handlers.onEmailSent(entry)}>
          <Mail size={14} aria-hidden="true" /> {entry.sentVia === 'email' ? 'Enviado por e-mail' : 'Enviei por e-mail'}
        </button>
      </div>
    </>}
  </div>;
}
