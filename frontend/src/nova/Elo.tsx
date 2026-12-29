import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

const REFEITAS = /^\/(tech|studios|games|projetos|precos|contato|sobre|guias)(?=[/?#]|$)/;

/** Endereço oficial → a versão nova dela, quando existe. Na troca das rotas isto vira a identidade. */
export const novo = (rota: string) => (rota === '/' ? '/novo' : REFEITAS.test(rota) ? `/novo${rota}` : rota);

/** Link do conteúdo existente: interno vai para a página nova; site de cliente abre em outra aba. */
export default function Elo({ para, className, children }: { para: string; className?: string; children: ReactNode }) {
  if (/^https?:/.test(para)) {
    return <a href={para} className={className} target="_blank" rel="noopener noreferrer">{children}</a>;
  }
  // A Innovation Week é outro app, publicado na mesma origem: precisa recarregar.
  if (para.startsWith('/innovation-week')) return <a href={para} className={className}>{children}</a>;
  return <Link to={novo(para)} className={className}>{children}</Link>;
}
