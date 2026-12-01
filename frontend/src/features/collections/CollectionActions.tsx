import { Copy, FileCheck2, FileText, Link2, ListChecks, Mail, MessageCircle } from 'lucide-react';
import { whatsappUrl, type CollectionEntry } from './collectionsService';

export interface CollectionHandlers {
  onOpenWhatsapp(entry: CollectionEntry): void;
  onCopy(entry: CollectionEntry): void;
  onGenerateLink(entry: CollectionEntry): void;
  /** Escolher os itens da cobrança e gerar um link só com eles. */
  onCompose(entry: CollectionEntry): void;
  /** Anexar a nota fiscal enviada junto desta cobrança. */
  onInvoice(entry: CollectionEntry): void;
  /** Abre o e-mail semi-automático (copiar assunto e corpo). */
  onEmail(entry: CollectionEntry): void;
  /** "Enviei por e-mail": registra a etapa como enviada por e-mail. */
  onEmailSent(entry: CollectionEntry): void;
  onConfirm(entry: CollectionEntry, sent: boolean): void;
}

/**
 * Ações de uma cobrança, iguais na linha e no modal da mensagem: "Abrir no
 * WhatsApp" é a principal; copiar e gerar link são ícones. Depois do clique,
 * se o Evolution não confirmar o envio, a equipe confirma (Enviei / Não enviei).
 */
export function CollectionActions({ entry, busy, handlers }: {
  entry: CollectionEntry; busy: boolean; handlers: CollectionHandlers;
}) {
  const url = whatsappUrl(entry);
  return <span className="followup__actions">
    {entry.needsLink && <button type="button" className="panel-iconbtn" disabled={busy}
      aria-label={`Gerar link de pagamento para ${entry.clientName}`} title="Gerar link de pagamento (há item sem link)"
      onClick={() => handlers.onGenerateLink(entry)}>
      <Link2 size={15} aria-hidden="true" />
    </button>}
    <button type="button" className="panel-iconbtn" disabled={busy}
      aria-label={`Montar cobrança para ${entry.clientName}`} title="Montar cobrança (escolher itens)"
      onClick={() => handlers.onCompose(entry)}>
      <ListChecks size={15} aria-hidden="true" />
    </button>
    <button type="button"
      className={`panel-iconbtn${entry.requiresInvoice && !entry.invoiceCount ? ' collection-invoice--due' : ''}`}
      disabled={busy} onClick={() => handlers.onInvoice(entry)}
      aria-label={`Nota fiscal da cobrança de ${entry.clientName}`}
      title={entry.invoiceCount ? 'Nota fiscal anexada' : entry.requiresInvoice
        ? 'Cliente exige nota fiscal: anexar' : 'Anexar nota fiscal'}>
      {entry.invoiceCount ? <FileCheck2 size={15} aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />}
    </button>
    <button type="button" className="panel-iconbtn" aria-label={`Cobrar ${entry.clientName} por e-mail`}
      title={entry.email ? 'E-mail (copiar assunto e corpo)' : 'E-mail (cliente sem e-mail no cadastro)'}
      onClick={() => handlers.onEmail(entry)}>
      <Mail size={15} aria-hidden="true" />
    </button>
    <button type="button" className="panel-iconbtn" aria-label={`Copiar mensagem para ${entry.clientName}`}
      title="Copiar mensagem" onClick={() => handlers.onCopy(entry)}>
      <Copy size={15} aria-hidden="true" />
    </button>
    {entry.openedAt && !entry.sentAt ? <span className="followup__actions" role="group" aria-label="Confirmar envio">
      <small className="followup__when">O WhatsApp não confirmou. Enviou?</small>
      <button type="button" className="panel-btn panel-btn--sm" disabled={busy}
        onClick={() => handlers.onConfirm(entry, true)}>Enviei</button>
      <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy}
        onClick={() => handlers.onConfirm(entry, false)}>Não enviei</button>
    </span> : !entry.sentAt && (url
      ? <a className="panel-btn panel-btn--sm" href={url} target="_blank" rel="noreferrer"
        onClick={() => handlers.onOpenWhatsapp(entry)}>
        <MessageCircle size={14} aria-hidden="true" /> Abrir no WhatsApp
      </a>
      : <button type="button" className="panel-btn panel-btn--sm" disabled={busy} title="Cliente sem telefone no cadastro"
        onClick={() => handlers.onConfirm(entry, true)}>Sem telefone · marcar enviado</button>)}
  </span>;
}
