import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** Link do conteúdo existente: interno navega sem recarregar; site de cliente abre em outra aba. */
export default function Elo({ para, className, children }: { para: string; className?: string; children: ReactNode }) {
  if (/^https?:/.test(para)) {
    return <a href={para} className={className} target="_blank" rel="noopener noreferrer">{children}</a>;
  }
  // A Innovation Week é outro app, publicado na mesma origem: precisa recarregar.
  if (para.startsWith('/innovation-week')) return <a href={para} className={className}>{children}</a>;
  return <Link to={para} className={className}>{children}</Link>;
}
