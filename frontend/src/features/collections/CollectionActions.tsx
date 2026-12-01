import { FileCheck2, FileText, Link2, ListChecks, MessageCircle } from 'lucide-react';
import { whatsappUrl, type CollectionEntry } from './collectionsService';

export interface CollectionHandlers {
  onOpenWhatsapp(entry: CollectionEntry): void;
  onCopy(entry: CollectionEntry): void;
  onGenerateLink(entry: CollectionEntry): void;
  /** Escolher os itens da cobrança e gerar um link só com eles. */
  onCompose(entry: CollectionEntry): void;
  /** Anexar a nota fiscal enviada junto desta cobrança. */
  onInvoice(entry: CollectionEntry): void;
  /** "Enviei por e-mail": registra a etapa como enviada por e-mail. */
  onEmailSent(entry: CollectionEntry): void;
  onConfirm(entry: CollectionEntry, sent: boolean): void;
}

/**
 * "Abrir no WhatsApp" (wa.me) e, depois do clique sem confirmação do
 * Evolution, a pergunta Enviei / Não enviei. Usado na linha e no drawer.
 */
export function WhatsappAction({ entry, busy, handlers }: {
  entry: CollectionEntry; busy: boolean; handlers: CollectionHandlers;
}) {
  const url = whatsappUrl(entry);
  if (entry.sentAt) return null;
  if (entry.openedAt) {
    return <span className="followup__actions" role="group" aria-label="Confirmar envio">
      <small className="followup__when">O WhatsApp não confirmou. Enviou?</small>
      <button type="button" className="panel-btn panel-btn--sm" disabled={busy}
        onClick={() => handlers.onConfirm(entry, true)}>Enviei</button>
      <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy}
        onClick={() => handlers.onConfirm(entry, false)}>Não enviei</button>
    </span>;
  }
  return url
    ? <a className="panel-btn panel-btn--sm" href={url} target="_blank" rel="noreferrer"
      onClick={() => handlers.onOpenWhatsapp(entry)}>
      <MessageCircle size={14} aria-hidden="true" /> Abrir no WhatsApp
    </a>
    : <button type="button" className="panel-btn panel-btn--sm" disabled={busy} title="Cliente sem telefone no cadastro"
      onClick={() => handlers.onConfirm(entry, true)}>Sem telefone · marcar enviado</button>;
}

/**
 * Ações da linha, só o necessário: gerar link (quando falta), montar
 * cobrança, nota fiscal e Abrir no WhatsApp. Mensagem, copiar e e-mail ficam
 * no drawer do cliente (clique na linha).
 */
export function CollectionActions({ entry, busy, handlers }: {
  entry: CollectionEntry; busy: boolean; handlers: CollectionHandlers;
}) {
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
    <WhatsappAction entry={entry} busy={busy} handlers={handlers} />
  </span>;
}
