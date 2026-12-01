import { Copy, ExternalLink, Link2 } from 'lucide-react';
import type { MonthlyLink } from '../../finance/financeService';

/**
 * Ao lado do Ativa/Inativa: o link do mês do projeto (copiar, abrir, marcar
 * enviado) ou, se ainda não houver, o ícone que gera na hora. O envio ao
 * cliente é manual.
 */
export function MonthlyLinkActions({ projectName, link, busy, onGenerate, onCopy, onSent }: {
  projectName: string; link: MonthlyLink | undefined; busy: boolean;
  onGenerate(): void; onCopy(url: string): void; onSent(id: string): void;
}) {
  if (!link) {
    return <button type="button" className="panel-iconbtn fees__billing-icon" disabled={busy}
      aria-label={`Gerar link do mês de ${projectName}`} title="Gerar link do mês" onClick={onGenerate}>
      <Link2 size={14} />
    </button>;
  }
  const situation = link.opened ? 'aberto pelo cliente' : link.sent_at ? 'enviado' : 'não enviado';
  return <span className="fees__billing-actions">
    <button type="button" className="panel-iconbtn fees__billing-icon"
      aria-label={`Copiar link do mês de ${projectName}`} title={`Copiar link do mês (${situation})`}
      onClick={() => onCopy(link.url)}>
      <Copy size={14} />
    </button>
    <a className="panel-iconbtn fees__billing-icon" href={link.url} target="_blank" rel="noreferrer"
      aria-label={`Abrir link do mês de ${projectName}`} title="Abrir link do mês">
      <ExternalLink size={14} />
    </a>
    {link.sent_at ? <small>{situation}</small>
      : <button type="button" className="panel-link" onClick={() => onSent(link.id)}>Marcar enviado</button>}
  </span>;
}
