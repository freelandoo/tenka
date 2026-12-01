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
/** Seções da aba: o que fazer primeiro fica em cima. O envio ao cliente é manual. */
const GROUPS: Array<[string, string, (link: Link, today: string) => boolean]> = [
  ['Para enviar', 'Copie e mande ao cliente; depois marque como enviado.',
    (l) => l.status === 'open' && !l.sent_at],
  ['Cobrar de novo', 'Já enviados, com vencimento passado e sem pagamento.',
    (l, today) => l.status === 'open' && Boolean(l.sent_at) && Boolean(l.due_date) && l.due_date! < today],
  ['Aguardando pagamento', 'Enviados e ainda dentro do prazo.',
    (l, today) => l.status === 'open' && Boolean(l.sent_at) && !(l.due_date && l.due_date < today)],
  ['Encerrados', '', (l) => l.status !== 'open'],
];

/** Um link: cliente, total, situação e ações. */
function LinkCard({ link, expanded, onExpand, onCopy, onSent, onRevoke }: {
  link: Link; expanded: boolean; onExpand(): void; onCopy(): void; onSent(): void; onRevoke(): void;
}) {
  const last = link.events.at(-1);
  return <section className="cart-panel" style={{ display: 'grid', gap: 8 }}>
    <header style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <div>
        <h3 className="cart-panel__title">{link.client_name}{link.auto ? ' · link do mês' : ''}</h3>
        <small>{link.items.length} item(ns)
          {link.due_date ? ` · vence ${link.due_date.split('-').reverse().join('/')}` : ''}
          {link.sent_at ? ` · enviado ${when(link.sent_at)}` : ''}{link.opened ? ' · aberto pelo cliente' : ''}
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
      <button type="button" className="panel-link" onClick={onExpand}>{expanded ? 'Ocultar detalhes' : 'Ver itens e linha do tempo'}</button>
      {link.status === 'open' && <button type="button" className="panel-link" onClick={onCopy}>Copiar link</button>}
      {link.status === 'open' && <button type="button" className="panel-link" onClick={onSent}>
        {link.sent_at ? 'Marcar enviado de novo' : 'Marcar enviado'}</button>}
      {link.status === 'open' && <button type="button" className="panel-link" onClick={onRevoke}>Revogar</button>}
    </div>
    {expanded && <div style={{ display: 'grid', gap: 8 }}>
      <ul style={{ margin: 0, paddingLeft: 18 }}>
        {link.items.map((item) => <li key={item.description}>{item.description} · {formatCurrencyFromCents(Number(item.amountCents))}</li>)}
      </ul>
      <ol style={{ margin: 0, paddingLeft: 18, color: 'var(--panel-text-dim)' }}>
        {link.events.map((event, index) => <li key={index}>{when(event.at)} · {eventLabel(event)}</li>)}
      </ol>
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
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const markSent = async (link: finance.ClientLinkSummary) => {
    try { await finance.markClientLinkSent(link.id); toast('success', 'Marcado como enviado.'); load(); }
    catch { toast('error', 'Não foi possível marcar.'); }
  };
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
        : GROUPS.map(([title, hint, test]) => {
          const group = links.filter((link) => test(link, today));
          if (!group.length) return null;
          const closed = title === 'Encerrados';
          const body = group.map((link) => <LinkCard key={link.id} link={link} expanded={open === link.id}
            onExpand={() => setOpen(open === link.id ? null : link.id)} onCopy={() => copy(link.url)}
            onSent={() => void markSent(link)} onRevoke={() => void revoke(link)} />);
          return closed
            ? <details key={title}><summary className="cart-panel__hint">{title} ({group.length})</summary>
              <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>{body}</div></details>
            : <div key={title} style={{ display: 'grid', gap: 10 }}>
              <h3 className="cart-panel__title">{title} ({group.length})</h3>
              <small className="cart-panel__hint">{hint}</small>
              {body}
            </div>;
        })}
  </div>;
}
