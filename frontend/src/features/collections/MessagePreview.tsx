import { PanelOverlay } from '../panel/PanelOverlay';
import { CollectionActions, type CollectionHandlers } from './CollectionActions';
import type { CollectionEntry } from './collectionsService';

/** Prévia da mensagem num modal simples, com as mesmas ações embaixo. */
export function MessagePreview({ entry, busy, handlers, onClose }: {
  entry: CollectionEntry; busy: boolean; handlers: CollectionHandlers; onClose(): void;
}) {
  return <PanelOverlay variant="modal" size="fluid" labelledBy="collection-message-title" onClose={onClose}>
    <section style={{ display: 'grid', gap: 12 }}>
      <h2 id="collection-message-title" className="cart-panel__title">Mensagem para {entry.clientName}</h2>
      <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 14, margin: 0, padding: 12,
        borderRadius: 10, background: 'var(--panel-surface-2, rgba(127,127,127,.08))' }}>{entry.message}</pre>
      <small className="cart-panel__hint">Texto fixo da etapa. Para ajustar, edite no WhatsApp antes de enviar.</small>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <CollectionActions entry={entry} busy={busy} handlers={handlers} />
      </div>
    </section>
  </PanelOverlay>;
}
