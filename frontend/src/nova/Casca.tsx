import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { CONTACT_EMAIL, LOCATION_LINE, PHONE_DISPLAY, PHONE_E164 } from '../config/contact';
import { useGoogleFonts } from '../hooks/useGoogleFonts';
import { routeFor } from '../seo/routes';
import { scrollToTopNow } from '../components/site-transition/lenisInstance';
import { useNoindex, useSeo } from '../seo/useSeo';
import Elo from './Elo';
import Logo from './Logo';
import Redes from './Redes';
import { ABERTURAS, DIVISOES } from './conteudo';
import { CORES, type Divisao } from './contrato';
import './nova.css';
import './secoes.css';

const PAGINAS = [
  { para: '/projetos', nome: 'Projetos' },
  { para: '/precos', nome: 'Preços' },
  { para: '/sobre', nome: 'Sobre' },
  { para: '/guias', nome: 'Guias' },
];

/** Cabeçalho, cores da divisão e rodapé de toda página nova. */
export default function Casca({ divisao, titulo, jogando, children }: {
  divisao: Divisao;
  /** Só para página fora de `seo/routes`. */
  titulo?: string;
  jogando?: boolean;
  children: ReactNode;
}) {
  useGoogleFonts('family=Hanken+Grotesk:wght@400;500;600;800&family=Montserrat:wght@800');
  const { pathname } = useLocation();
  // Título, descrição e dados do Google vêm de `seo/routes`; o que não está lá fica fora da busca.
  useSeo(pathname);
  useNoindex(!routeFor(pathname));
  const { nome } = ABERTURAS[divisao];
  const cores = CORES[divisao];
  const contato = divisao === 'group' ? '/contato' : `/contato?divisao=${divisao}`;
  const divisoes = DIVISOES.map((d) => ({ para: `/${d.id}`, nome: d.nome.replace('Tenka ', ''), id: d.id }));

  useEffect(() => {
    if (titulo) document.title = `${titulo} | ${nome}`;
  }, [titulo, nome]);

  return (
    <div
      className="nv-raiz"
      data-divisao={divisao}
      data-jogando={jogando}
      style={{ '--nv-cor': cores.cor, '--nv-logo': cores.cor, '--nv-tinta': cores.tinta, '--nv-fundo': cores.fundo } as CSSProperties}
    >
      <header className="nv-topo">
        <Elo para={divisao === 'group' ? '/' : `/${divisao}`} className="nv-marca">
          <Logo divisao={divisao} />
        </Elo>
        <nav aria-label="Principal">
          <div className="nv-nav">
            {/* No próprio início, o clique volta para o topo. */}
            <Link to="/" className="nv-casa" aria-label="Início" title="Início" onClick={() => pathname === '/' && scrollToTopNow()}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11.5 12 4l9 7.5M5.5 9.5V20h13V9.5M10 20v-6h4v6" /></svg>
            </Link>
            {divisoes.filter((d) => d.id !== divisao).map((d) => <Elo key={d.id} para={d.para}>{d.nome}</Elo>)}
            {PAGINAS.slice(0, 2).map((p) => <Elo key={p.para} para={p.para}>{p.nome}</Elo>)}
          </div>
          <Elo para={contato} className="nv-botao nv-botao--topo">Conversar</Elo>
          {/* A chave fecha o menu ao trocar de página. */}
          <details className="nv-menu" key={pathname}>
            <summary aria-label="Menu"><i /><i /></summary>
            <div>
              <Elo para="/">Início</Elo>
              {[...divisoes, ...PAGINAS].map((p) => <Elo key={p.para} para={p.para}>{p.nome}</Elo>)}
            </div>
          </details>
        </nav>
      </header>

      <main>{children}</main>

      <footer className="nt-rodape">
        <div className="nt-assina">
          <Elo para="/"><Logo divisao="group" /></Elo>
          <Redes />
        </div>
        <nav aria-label="Divisões">
          <strong>Divisões</strong>
          <Elo para="/">Tenka Group</Elo>
          {DIVISOES.map((d) => <Elo key={d.id} para={`/${d.id}`}>{d.nome}</Elo>)}
        </nav>
        <nav aria-label="Páginas">
          <strong>Páginas</strong>
          {PAGINAS.map((p) => <Elo key={p.para} para={p.para}>{p.nome}</Elo>)}
          <Elo para="/loja">Loja</Elo>
        </nav>
        <address>
          <strong>Contato</strong>
          <a href={`tel:${PHONE_E164}`}>{PHONE_DISPLAY}</a>
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          <span>{LOCATION_LINE}. Atendimento online para todo o país.</span>
        </address>
        <p>
          <span>© {new Date().getFullYear()} Tenka Group</span>
          <Elo para="/politica-de-privacidade">Privacidade</Elo>
        </p>
      </footer>
    </div>
  );
}
