import { useLocation } from 'react-router-dom';
import { GUIDES_HUB, PILLARS, guideFor, pillarOf, questionsOf } from '../../guides';
import type { Guide } from '../../guides/types';
import { normalizePath } from '../../seo/routes';
import { Duvidas, Final } from '../Blocos';
import Casca from '../Casca';
import Elo from '../Elo';
import type { DivisaoFilha } from '../contrato';
import { Atalhos, Bloco, Topo } from './Interna';
import NaoAchou from './NaoAchou';

/** O guia não declara a divisão; a cor dele, sim. */
const DIVISAO: Record<string, DivisaoFilha> = { '#00B8B3': 'tech', '#D9232E': 'studios', '#FF6A0A': 'games' };
const links = (gs: Guide[]) => gs.map((g) => ({ to: g.path, label: g.h1 }));

export default function Guia() {
  const rota = normalizePath(useLocation().pathname).replace(/^\/novo/, '');
  if (rota === GUIDES_HUB) {
    return (
      <Casca divisao="group" titulo="Guias">
        <Topo titulo="Guias da Tenka." texto="Respostas diretas para as perguntas que chegam antes de cada projeto." />
        {PILLARS.map((p) => <Bloco key={p.path} titulo={p.h1}><Atalhos itens={links([p, ...questionsOf(p)])} /></Bloco>)}
      </Casca>
    );
  }
  const g = guideFor(rota);
  if (!g) return <NaoAchou />;
  const tema = pillarOf(g);
  const divisao = DIVISAO[g.accent] ?? 'tech';

  return (
    <Casca divisao={divisao} titulo={g.h1} key={rota}>
      <Topo trilha={[{ para: GUIDES_HUB, nome: 'Guias' }, ...(tema ? [{ para: tema.path, nome: tema.h1 }] : [])]} titulo={g.h1} texto={g.lead} />
      {g.blocks.map((b) => (
        <Bloco key={b.h2} titulo={b.h2}>
          {b.p?.map((t) => <p key={t}>{t}</p>)}
          {b.list && <ul className="nt-lista">{b.list.map((t) => <li key={t}>{t}</li>)}</ul>}
          {b.table && (
            <div className="nt-tabela" tabIndex={0} role="region" aria-label={b.h2}>
              <table>
                <thead><tr>{b.table.head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
                <tbody>
                  {b.table.rows.map(([nome, ...resto]) => (
                    <tr key={nome}><th scope="row">{nome}</th>{resto.map((v, i) => <td key={i}>{v}</td>)}</tr>
                  ))}
                </tbody>
              </table>
              {b.table.note && <p>{b.table.note}</p>}
            </div>
          )}
        </Bloco>
      ))}
      {!tema && questionsOf(g).length > 0 && <Bloco titulo="Perguntas deste tema."><Atalhos itens={links(questionsOf(g))} /></Bloco>}
      <Bloco titulo="Perguntas frequentes."><Duvidas itens={g.faqs.map((f) => ({ question: f.q, answer: f.a }))} /></Bloco>
      {g.sources && <Bloco titulo="Fontes oficiais."><Atalhos itens={g.sources.map((s) => ({ to: s.href, label: s.label }))} /></Bloco>}
      <Bloco titulo="Continue por aqui.">
        <Elo para={g.links.product.to} className="nv-botao">{g.links.product.label}</Elo>
        <Atalhos itens={[g.links.making, ...(g.related ?? [])]} />
      </Bloco>
      <Final rota={rota} divisao={divisao} titulo="Ficou com alguma dúvida?" botao="Perguntar no WhatsApp" />
    </Casca>
  );
}
