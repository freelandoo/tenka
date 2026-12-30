import { ClientLink } from '../../clients/ClientLink';
import { usePanelConfirm } from '../../panel/usePanelConfirm';
import { useCallback, useEffect, useState } from 'react';
import { formatCurrencyFromCents } from '../../panel/format';
import { useToast } from '../../panel/ToastContext';
import * as finance from '../financeService';
import { NewClientLink } from './NewClientLink';
import { PanelOverlay } from '../../panel/PanelOverlay';

const STATUS = { open: 'Aberto', paid: 'Pago', revoked: 'Revogado' } as const;
const METHOD = { pix: 'Pix', card: 'Cartão' } as const;

/** Texto de cada acontecimento da linha do tempo do link. */
function eventLabel(event: finance.ClientLinkEvent): string {
  const detail = event.detail ?? {};
  switch (event.kind) {
    case 'created': return `Criado com ${detail.items} item(ns)`;
    case 'opened': return 'Cliente abriu o link';
    case 'chosen': return detail.installments
      ? `Escolheu Pix em ${detail.installments}x, todo dia ${detail.day} (1ª em ${String(detail.firstDue).split('-').reverse().join('/')})`
      : `Escolheu ${detail.method === 'pix' ? 'Pix' : 'cartão'}`;
    case 'installment_pix_ready': return `Pix gerado: ${String(detail.description)}`;
    case 'installment_paid': return `Pago: ${String(detail.description)}`;
    case 'recurring_link': return 'Cliente abriu a escolha da mensalidade dos próximos meses';
    case 'auto_month': return event.detail?.now ? 'Link do mês gerado na hora' : 'Link do mês gerado (7 dias antes do vencimento)';
    case 'sent': return 'Marcado como enviado ao cliente';
    case 'service_pix': return `Serviço com Pix a cada vencimento: ${String(detail.name)}`;
    case 'pix_ready': return 'Pix gerado no Asaas';
    case 'paid': return `Pago${detail.method === 'card' && detail.installments ? ` no cartão em ${detail.installments}x` : ''}`;
    case 'revoked': return 'Revogado';
    case 'card_status': return `Cartão: ${String(detail.status)}`;
    case 'checkout_uncertain': return 'Checkout do cartão precisa de revisão';
    case 'review': return `Revisão: ${String(detail.reason)}`;
    default: return event.kind;
  }
}

type Link = finance.ClientLinkSummary;

/**
 * Um link: cliente, total, situação e o que o cliente fez. O aviso ao cliente
 * é em Atendimento → Cobranças; aqui é acompanhar, copiar e revogar.
 */
function LinkCard({ link, expanded, onExpand, onCopy, onRevoke }: {
  link: Link; expanded: boolean; onExpand(): void; onCopy(): void; onRevoke(): void;
}) {
  const last = link.events.at(-1);
  return <section className="cart-panel" style={{ display: 'grid', gap: 8 }}>
    <header style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <div>
        <h3 className="cart-panel__title"><ClientLink id={link.client_id}>{link.client_name}</ClientLink>{link.auto ? ' · link do mês' : ''}</h3>
        <small>{link.items.length} item(ns)
          {link.due_date ? ` · vence ${link.due_date.split('-').reverse().join('/')}` : ''}
          {link.opened ? ' · aberto pelo cliente' : ''}
          {last ? ` · ${eventLabel(last)} (${when(last.at)})` : ''}</small>
      </div>
      <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <strong>{formatCurrencyFromCents(Number(link.total_cents))}</strong>
        <span className={`finance-badge finance-badge--${link.status === 'paid' ? 'received' : link.status === 'revoked' ? 'cancelled' : 'pending'}`}>
          {STATUS[link.status]}{link.method ? ` · ${METHOD[link.method]}` : ''}
          {link.installments ? ` ${link.installments}x · dia ${link.installment_day}` : ''}</span>
      </span>
    </header>
    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      <button type="button" className="panel-link" onClick={onExpand}>{expanded ? 'Ocultar linha do tempo' : 'Ver linha do tempo e itens'}</button>
      {link.status === 'open' && <button type="button" className="panel-link" onClick={onCopy}>Copiar link</button>}
      {link.status === 'open' && <button type="button" className="panel-link" onClick={onRevoke}>Revogar</button>}
    </div>
    {expanded && <div style={{ display: 'grid', gap: 8 }}>
      <ol style={{ margin: 0, paddingLeft: 18 }}>
        {link.events.map((event, index) => <li key={index}>{when(event.at)} · {eventLabel(event)}</li>)}
      </ol>
      <ul style={{ margin: 0, paddingLeft: 18, color: 'var(--panel-text-dim)' }}>
        {link.items.map((item) => <li key={item.description}>{item.description} · {formatCurrencyFromCents(Number(item.amountCents))}</li>)}
      </ul>
    </div>}
  </section>;
}

const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/**
 * Aba "Links de cobrança": montar links com várias cobranças de um cliente e
 * acompanhar o que o cliente fez em cada um (abriu, escolheu, pagou).
 */
export function ClientLinksView() {
  const { toast } = useToast();
  const [links, setLinks] = useState<finance.ClientLinkSummary[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const load = useCallback(() => {
    finance.fetchClientLinks().then(setLinks).catch(() => toast('error', 'Não foi possível carregar os links.'));
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const copy = (url: string) => void navigator.clipboard.writeText(url)
    .then(() => toast('success', 'Link copiado.')).catch(() => toast('error', 'Não foi possível copiar.'));
  const { ask, question } = usePanelConfirm('Revogar link de cobrança?', 'Revogar link');
  const revoke = async (link: finance.ClientLinkSummary) => {
    if (!await ask(`Revogar o link de ${link.client_name}? As cobranças voltam a ficar livres.`)) return;
    try { await finance.revokeClientLink(link.id); toast('success', 'Link revogado.'); load(); }
    catch (error) {
      toast('error', error instanceof Error && error.message === 'pix-ja-gerado'
        ? 'O cliente já gerou o Pix deste link; ele não pode ser revogado por aqui.' : 'Não foi possível revogar.');
    }
  };

  const card = (link: Link) => <LinkCard key={link.id} link={link} expanded={open === link.id}
    onExpand={() => setOpen(open === link.id ? null : link.id)} onCopy={() => copy(link.url)} onRevoke={() => void revoke(link)} />;
  const active = (links ?? []).filter((link) => link.status === 'open');
  const closed = (links ?? []).filter((link) => link.status !== 'open');

  return <div style={{ display: 'grid', gap: 14 }}>
      {question}
    <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap', marginBottom: 8 }}>
      <button type="button" className="panel-btn" onClick={() => setCreating(true)}>Novo link de cobrança</button>
      <p className="cart-panel__hint" style={{ margin: 0, flex: '1 1 280px' }}>Junte etapas, mensalidades e serviços de um cliente num link só. O aviso ao cliente fica em Atendimento → Cobranças.</p>
    </div>
    {creating && <PanelOverlay variant="modal" size="fluid" labelledBy="new-client-link-title" onClose={() => setCreating(false)}>
      <NewClientLink onCancel={() => setCreating(false)} onCreated={(url) => { setCreating(false); copy(url); load(); }} />
    </PanelOverlay>}

    {!links ? <p className="cart-panel__hint">Carregando links…</p>
      : !links.length ? <p className="cart-panel__hint">Nenhum link gerado ainda.</p>
        : <>
          <div style={{ display: 'grid', gap: 10 }}>
            <h3 className="cart-panel__title">Abertos ({active.length})</h3>
            {active.length ? active.map(card) : <small className="cart-panel__hint">Nenhum link aberto.</small>}
          </div>
          {closed.length > 0 && <details>
            <summary className="cart-panel__hint">Pagos e revogados ({closed.length})</summary>
            <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>{closed.map(card)}</div>
          </details>}
        </>}
  </div>;
}
