import { useCallback, useEffect, useMemo, useState } from 'react';
import { subscribeRealtime } from '../../lib/api/events';
import { useToast } from '../panel/ToastContext';
import type { CollectionHandlers } from './CollectionActions';
import { CollectionRow } from './CollectionRow';
import { MessagePreview } from './MessagePreview';
import { HistoryDrawer } from './HistoryDrawer';
import { InvoiceModal } from './InvoiceModal';
import { PanelOverlay } from '../panel/PanelOverlay';
import { NewClientLink } from '../finance/clientLinks/NewClientLink';
import * as service from './collectionsService';
import type { Bucket, CollectionEntry } from './collectionsService';

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

const SECTIONS: Array<[Bucket, string]> = [
  ['atrasado', 'Atrasados'], ['hoje', 'Vence hoje'], ['amanha', 'Vence amanhã'], ['semana', 'Próximos 7 dias'],
];

/**
 * Atendimento → Cobranças: quem avisar hoje, do mais urgente ao menos. O envio
 * é manual (Abrir no WhatsApp); o Evolution confirma quando a mensagem sai e,
 * sem confirmação, a linha pergunta se foi enviada.
 */
export function CollectionsView() {
  const { toast } = useToast();
  const [items, setItems] = useState<CollectionEntry[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [historyOf, setHistoryOf] = useState<CollectionEntry | null>(null);
  const [composing, setComposing] = useState<CollectionEntry | null>(null);
  const [invoiceFor, setInvoiceFor] = useState<CollectionEntry | null>(null);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());

  const load = useCallback(async () => {
    try { setItems(await service.fetchCollections()); }
    catch { setItems([]); toast('error', 'Não foi possível carregar as cobranças.'); }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);
  // Mensagem nova no WhatsApp pode confirmar um envio; pagamento tira o cliente da lista.
  useEffect(() => subscribeRealtime(['wa_conversations', 'subscription_payments', 'project_payments'],
    () => void load()), [load]);

  const run = useCallback(async (entry: CollectionEntry, action: () => Promise<unknown>, ok?: string) => {
    setBusy(entry.clientId);
    try { await action(); if (ok) toast('success', ok); await load(); }
    catch { toast('error', 'Não foi possível concluir.'); }
    finally { setBusy(null); }
  }, [load, toast]);

  const handlers: CollectionHandlers = useMemo(() => ({
    onOpenWhatsapp: (entry) => void run(entry, () => service.markOpened(entry)),
    onCopy: (entry) => void navigator.clipboard.writeText(entry.message)
      .then(() => toast('success', 'Mensagem copiada.')).catch(() => toast('error', 'Não foi possível copiar.')),
    onGenerateLink: (entry) => void run(entry, () => service.generateLink(entry), 'Link gerado; a mensagem já está com ele.'),
    onCompose: (entry) => setComposing(entry),
    onInvoice: (entry) => setInvoiceFor(entry),
    onConfirm: (entry, sent) => void run(entry, () => (sent ? service.markSent(entry) : service.markOpened(entry, false)),
      sent ? 'Envio confirmado.' : undefined),
  }), [run, toast]);

  const pending = (items ?? []).filter((entry) => !entry.sentAt);
  const done = (items ?? []).filter((entry) => entry.sentAt);
  const previewing = items?.find((entry) => entry.clientId === preview) ?? null;
  const row = (entry: CollectionEntry) => <CollectionRow key={entry.clientId} entry={entry} today={today}
    busy={busy === entry.clientId} handlers={handlers} onPreview={() => setPreview(entry.clientId)}
    onHistory={() => setHistoryOf(entry)} />;

  return (
    <section className="leads followup" aria-label="Cobranças de clientes">
      <div className="leads__head">
        <p className="followup__summary">
          {items === null ? 'Carregando…' : pending.length
            ? `${pending.length} ${pending.length === 1 ? 'cliente para avisar' : 'clientes para avisar'} hoje`
            : 'Nenhuma cobrança para enviar hoje.'}
        </p>
      </div>
      {SECTIONS.map(([bucket, title]) => {
        const group = pending.filter((entry) => entry.bucket === bucket);
        if (!group.length) return null;
        return <div key={bucket} style={{ marginBottom: 18 }}>
          <h3 className="cart-panel__title" style={{ marginBottom: 8 }}>{title} ({group.length})</h3>
          <ul className="followup__rows">{group.map(row)}</ul>
        </div>;
      })}
      {done.length > 0 && <details>
        <summary className="followup__summary">Já avisados nesta etapa ({done.length})</summary>
        <ul className="followup__rows" style={{ marginTop: 8 }}>{done.map(row)}</ul>
      </details>}
      {previewing && <MessagePreview entry={previewing} busy={busy === previewing.clientId} handlers={handlers}
        onClose={() => setPreview(null)} />}
      {composing && <PanelOverlay variant="modal" size="fluid" labelledBy="new-client-link-title"
        onClose={() => setComposing(null)}>
        <NewClientLink fixedClient={{ id: composing.clientId, name: composing.clientName }}
          preselectUntil={addDays(today, 7)} onCancel={() => setComposing(null)}
          onCreated={() => { setComposing(null); toast('success', 'Cobrança montada; a mensagem já está com o link.'); void load(); }} />
      </PanelOverlay>}
      {invoiceFor && <InvoiceModal entry={invoiceFor} onClose={() => setInvoiceFor(null)}
        onSaved={() => { setInvoiceFor(null); void load(); }} />}
      {historyOf && <HistoryDrawer clientId={historyOf.clientId} clientName={historyOf.clientName}
        onClose={() => setHistoryOf(null)} />}
    </section>
  );
}
