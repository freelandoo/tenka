import { useEffect, type CSSProperties, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import TenkaSymbol from '../components/TenkaSymbol';
import { CONTACT_EMAIL, LOCATION_LINE, PHONE_DISPLAY, PHONE_E164 } from '../config/contact';
import { useGoogleFonts } from '../hooks/useGoogleFonts';
import { useNoindex } from '../seo/useSeo';
import Elo from './Elo';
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
  titulo?: string;
  jogando?: boolean;
  children: ReactNode;
}) {
  useNoindex();
  useGoogleFonts('family=Hanken+Grotesk:wght@400;500;600;800');
  const { pathname } = useLocation();
  const { nome } = ABERTURAS[divisao];
  const cores = CORES[divisao];
  const contato = divisao === 'group' ? '/contato' : `/contato?divisao=${divisao}`;
  const divisoes = DIVISOES.map((d) => ({ para: `/${d.id}`, nome: d.nome.replace('Tenka ', ''), id: d.id }));

  useEffect(() => {
    document.title = titulo ? `${titulo} | ${nome}` : `${nome}: nova experiência`;
  }, [titulo, nome]);

  return (
    <div
      className="nv-raiz"
      data-divisao={divisao}
      data-jogando={jogando}
      style={{ '--nv-cor': cores.cor, '--nv-tinta': cores.tinta, '--nv-fundo': cores.fundo } as CSSProperties}
    >
      <header className="nv-topo">
        <Elo para={divisao === 'group' ? '/' : `/${divisao}`} className="nv-marca">
          <TenkaSymbol className="nv-simbolo" />
          <span>{nome}</span>
        </Elo>
        <nav aria-label="Principal">
          <div className="nv-nav">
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
        <address>
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          <a href={`tel:${PHONE_E164}`}>{PHONE_DISPLAY}</a>
          <span>{LOCATION_LINE}. Atendimento online para todo o país.</span>
        </address>
        <nav aria-label="Rodapé">
          <Elo para="/">Tenka Group</Elo>
          {[...divisoes, ...PAGINAS].map((p) => <Elo key={p.para} para={p.para}>{p.nome}</Elo>)}
          <Elo para="/loja">Loja</Elo>
          <Elo para="/politica-de-privacidade">Privacidade</Elo>
        </nav>
      </footer>
    </div>
  );
}
