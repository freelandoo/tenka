import { useParams } from 'react-router-dom';
import { CASE_STUDIES, caseBySlug, casePath } from '../../cases';
import { Final, Imagens } from '../Blocos';
import Casca from '../Casca';
import Elo from '../Elo';
import { Atalhos, Bloco, Itens, Topo } from './Interna';
import NaoAchou from './NaoAchou';

const data = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric' });

export default function Projeto() {
  const p = caseBySlug(useParams().slug);
  if (!p) return <NaoAchou />;
  const mesmos = CASE_STUDIES.filter((c) => c.division === p.division && c !== p);

  return (
    <Casca divisao={p.division} titulo={p.name} key={p.slug}>
      <Topo
        trilha={[{ para: '/projetos', nome: 'Projetos' }]}
        titulo={p.name}
        texto={p.hero.lead}
        acoes={
          <>
            {p.live && <Elo para={p.live.url} className="nv-botao">Ver no ar</Elo>}
            <Elo para={p.cta.to} className="nv-link">{p.cta.label}</Elo>
          </>
        }
      />
      <figure className="nt-tela">
        <img src={p.hero.image.src} alt={p.hero.image.alt} width={1440} height={900} fetchPriority="high" />
        {p.hero.mobile && <img className="nt-tela-celular" src={p.hero.mobile.src} alt={p.hero.mobile.alt} width={390} height={844} />}
      </figure>

      <Bloco titulo="O planejamento.">
        <p className="nt-grande">{p.planning.lead}</p>
        <h3 className="nt-sub">O que recebemos</h3>
        <ul className="nt-lista">{p.planning.inputs.map((i) => <li key={i}>{i}</li>)}</ul>
        <h3 className="nt-sub">O que decidimos</h3>
        <Itens itens={p.planning.decisions} />
      </Bloco>

      {p.chapters.map((c) => (
        <section className="nt-secao nt-capitulo" key={c.title}>
          <div className="nt-bloco">
            <h2>{c.title}</h2>
            <div>{c.paragraphs.map((t) => <p key={t.slice(0, 32)}>{t}</p>)}</div>
          </div>
          {c.images && <Imagens itens={c.images} />}
        </section>
      ))}

      <Bloco titulo="Passo a passo.">
        <ol className="nt-linha">
          {p.steps.map((s) => (
            <li key={s.title}><time dateTime={s.date}>{data(s.date)}</time><h3>{s.title}</h3><p>{s.body}</p></li>
          ))}
        </ol>
      </Bloco>

      <Bloco titulo="Com o que foi feito.">
        <dl className="nt-ficha">{p.stack.map((t) => <div key={t.name}><dt>{t.name}</dt><dd>{t.why}</dd></div>)}</dl>
      </Bloco>

      {mesmos.length > 0 && (
        <Bloco titulo="Outros projetos."><Atalhos itens={mesmos.map((c) => ({ to: casePath(c.slug), label: c.name }))} /></Bloco>
      )}
      <Final rota={casePath(p.slug)} divisao={p.division} titulo="Quer um projeto assim?" />
    </Casca>
  );
}
