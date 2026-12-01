import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Link2, MessageCircle } from 'lucide-react';
import { apiRequest } from '../../lib/api/client';
import { subscribeRealtime } from '../../lib/api/events';
import { useToast } from '../panel/ToastContext';
import { formatCurrencyFromCents } from '../panel/format';

/** Espelha backend/src/collections/list.ts. */
type Bucket = 'atrasado' | 'hoje' | 'amanha' | 'semana';
interface CollectionEntry {
  clientId: string; clientName: string; whatsapp: string | null; bucket: Bucket; days: number;
  dueDate: string; stage: string; sentAt: string | null; totalCents: number; needsLink: boolean; message: string;
  items: Array<{ kind: string; description: string; amountCents: number; dueDate: string; url: string | null }>;
}

const SECTIONS: Array<[Bucket, string]> = [
  ['atrasado', 'Atrasados'], ['hoje', 'Vence hoje'], ['amanha', 'Vence amanhã'], ['semana', 'Próximos 7 dias'],
];
/** Mesmas cores da lista de Acompanhamento. */
const BAND: Record<Bucket, string> = { atrasado: 'critico', hoje: 'agora', amanha: 'urgente', semana: 'chegando' };
const dayMonth = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

function whenLabel(entry: CollectionEntry): string {
  if (entry.days < 0) return `${-entry.days} ${entry.days === -1 ? 'dia' : 'dias'} de atraso · venceu ${dayMonth(entry.dueDate)}`;
  if (entry.days === 0) return 'Vence hoje';
  if (entry.days === 1) return `Vence amanhã (${dayMonth(entry.dueDate)})`;
  return `Vence em ${entry.days} dias (${dayMonth(entry.dueDate)})`;
}

/**
 * Atendimento → Cobranças: quem avisar hoje, do mais urgente ao menos. A
 * mensagem vem pronta para a etapa; o envio é manual (copiar ou abrir no
 * WhatsApp) e "Marcar enviado" tira o cliente da lista até a próxima etapa.
 */
export function CollectionsView() {
  const { toast } = useToast();
  const [items, setItems] = useState<CollectionEntry[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setItems((await apiRequest<{ items: CollectionEntry[] }>('/admin/collections')).items); }
    catch { setItems([]); toast('error', 'Não foi possível carregar as cobranças.'); }
  }, [toast]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => subscribeRealtime(['subscription_payments', 'project_payments'], () => void load()), [load]);

  const run = async (entry: CollectionEntry, action: () => Promise<unknown>, ok: string) => {
    setBusy(entry.clientId);
    try { await action(); toast('success', ok); await load(); }
    catch { toast('error', 'Não foi possível concluir.'); }
    finally { setBusy(null); }
  };
  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); toast('success', 'Mensagem copiada.'); }
    catch { toast('error', 'Não foi possível copiar.'); }
  };

  const { pending, done } = useMemo(() => ({
    pending: (items ?? []).filter((entry) => !entry.sentAt),
    done: (items ?? []).filter((entry) => entry.sentAt),
  }), [items]);

  const row = (entry: CollectionEntry) => (
    <li key={entry.clientId} className={`followup__row followup__row--${BAND[entry.bucket]}`}>
      <div className="followup__who">
        <strong>{entry.clientName}</strong>
        <span className="followup__project">{entry.items.map((item) => item.description).join(' · ')}</span>
      </div>
      <div className="followup__status">
        <span className="followup__band">{formatCurrencyFromCents(entry.totalCents)}</span>
        <span className="followup__when">{whenLabel(entry)}</span>
        {entry.sentAt && <span className="followup__when">Avisado nesta etapa</span>}
        <details>
          <summary className="followup__when">Ver mensagem</summary>
          <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13, margin: '6px 0 0' }}>{entry.message}</pre>
        </details>
      </div>
      <span className="followup__actions">
        {entry.needsLink && <button type="button" className="panel-btn panel-btn--sm" disabled={busy === entry.clientId}
          title="Há item sem link de pagamento"
          onClick={() => void run(entry, () => apiRequest(`/admin/collections/${entry.clientId}/link`, { method: 'POST' }),
            'Link gerado; a mensagem já está com ele.')}>
          <Link2 size={14} aria-hidden="true" /> Gerar link
        </button>}
        <button type="button" className="panel-btn panel-btn--sm" onClick={() => void copy(entry.message)}>
          <Copy size={14} aria-hidden="true" /> Copiar mensagem
        </button>
        {entry.whatsapp && <a className="panel-btn panel-btn--sm" target="_blank" rel="noreferrer"
          href={`https://wa.me/${entry.whatsapp}?text=${encodeURIComponent(entry.message)}`}>
          <MessageCircle size={14} aria-hidden="true" /> Abrir no WhatsApp
        </a>}
        {!entry.sentAt && <button type="button" className="panel-btn panel-btn--sm" disabled={busy === entry.clientId}
          onClick={() => void run(entry, () => apiRequest('/admin/collections/sent', { method: 'POST',
            body: { clientId: entry.clientId, dueDate: entry.dueDate, stage: entry.stage } }), 'Marcado como enviado.')}>
          <Check size={14} aria-hidden="true" /> Marcar enviado
        </button>}
      </span>
    </li>
  );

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
    </section>
  );
}
