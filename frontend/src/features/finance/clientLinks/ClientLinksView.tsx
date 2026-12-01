import { useCallback, useEffect, useState } from 'react';
import { formatCurrencyFromCents } from '../../panel/format';
import { useToast } from '../../panel/ToastContext';
import * as finance from '../financeService';
import { NewClientLink } from './NewClientLink';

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
  const revoke = async (link: finance.ClientLinkSummary) => {
    if (!window.confirm(`Revogar o link de ${link.client_name}? As cobranças voltam a ficar livres.`)) return;
    try { await finance.revokeClientLink(link.id); toast('success', 'Link revogado.'); load(); }
    catch (error) {
      toast('error', error instanceof Error && error.message === 'pix-ja-gerado'
        ? 'O cliente já gerou o Pix deste link; ele não pode ser revogado por aqui.' : 'Não foi possível revogar.');
    }
  };

  return <div style={{ display: 'grid', gap: 14 }}>
    {creating ? <NewClientLink onCancel={() => setCreating(false)} onCreated={(url) => {
      setCreating(false); copy(url); load();
    }} /> : <div>
      <button type="button" className="panel-btn" onClick={() => setCreating(true)}>Novo link de cobrança</button>
      <p className="cart-panel__hint">Junte etapas, mensalidades e serviços de um cliente num link só. O cliente escolhe Pix ou cartão e você acompanha aqui.</p>
    </div>}

    {!links ? <p className="cart-panel__hint">Carregando links…</p>
      : !links.length ? <p className="cart-panel__hint">Nenhum link gerado ainda.</p>
        : links.map((link) => {
          const last = link.events.at(-1);
          return <section key={link.id} className="cart-panel" style={{ display: 'grid', gap: 8 }}>
            <header style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <h3 className="cart-panel__title">{link.client_name}</h3>
                <small>{link.items.length} item(ns) · criado {when(link.created_at)}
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
              <button type="button" className="panel-link" onClick={() => setOpen(open === link.id ? null : link.id)}>
                {open === link.id ? 'Ocultar detalhes' : 'Ver itens e linha do tempo'}</button>
              {link.status === 'open' && <button type="button" className="panel-link" onClick={() => copy(link.url)}>Copiar link</button>}
              {link.status === 'open' && <button type="button" className="panel-link" onClick={() => void revoke(link)}>Revogar</button>}
            </div>
            {open === link.id && <div style={{ display: 'grid', gap: 8 }}>
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {link.items.map((item) => <li key={item.description}>{item.description} · {formatCurrencyFromCents(Number(item.amountCents))}</li>)}
              </ul>
              <ol style={{ margin: 0, paddingLeft: 18, color: 'var(--panel-text-dim)' }}>
                {link.events.map((event, index) => <li key={index}>{when(event.at)} · {eventLabel(event)}</li>)}
              </ol>
            </div>}
          </section>;
        })}
  </div>;
}
