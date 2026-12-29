import { useLocation } from 'react-router-dom';
import { normalizePath, routeFor } from '../../seo/routes';
import { serviceContentFor, servicesUnder } from '../../seo/services';
import { worksForService } from '../../works';
import { BotaoWhatsapp, Duvidas, Final, Passos } from '../Blocos';
import Casca from '../Casca';
import Elo from '../Elo';
import ObjetoVivo from '../ObjetoVivo';
import Obras from '../Obras';
import { ownOrigin } from '../../config/waOrigin';
import type { DivisaoFilha, Objeto } from '../contrato';
import { Atalhos, Bloco, Itens, Topo } from './Interna';
import NaoAchou from './NaoAchou';

/** Serviços que têm um objeto 3D próprio; os outros abrem com um projeto real. */
const OBJETO: [string, Objeto][] = [
  ['/games/treinamento-em-realidade-virtual', 'oculos'],
  ['/games/advergame-e-gamificacao', 'fliperama'],
  ['/studios/maquete-eletronica-3d', 'maquete'],
  ['/tech/sistemas-sob-medida', 'catraca'],
];

export default function Servico() {
  const rota = normalizePath(useLocation().pathname).replace(/^\/novo/, '');
  const seo = routeFor(rota);
  const c = serviceContentFor(rota);
  if (!seo || !c) return <NaoAchou />;

  const divisao = rota.split('/')[1] as DivisaoFilha;
  const objeto = OBJETO.find(([r]) => rota.startsWith(r))?.[1];
  const [obra, ...outras] = worksForService(rota);
  const filhas = servicesUnder(rota);
  const mae = c.parent.split('/').length > 2 ? [{ para: `/${divisao}`, nome: `Tenka ${divisao[0].toUpperCase()}${divisao.slice(1)}` }] : [];

  return (
    <Casca divisao={divisao} titulo={seo.h1} key={rota}>
      <Topo
        trilha={[...mae, { para: c.parent, nome: c.parentLabel.replace('TENKA', 'Tenka') }]}
        titulo={seo.h1}
        texto={seo.intro}
        acoes={ownOrigin(rota)
          ? <BotaoWhatsapp rota={rota}>{c.ctaLabel}</BotaoWhatsapp>
          : <Elo para={`/contato?divisao=${divisao}`} className="nv-botao">{c.ctaLabel}</Elo>}
        midia={objeto ? <ObjetoVivo objeto={objeto} /> : obra && (
          <figure className="nt-capa">
            <img src={obra.poster} alt={`${obra.name}: ${obra.kind}`} width={960} height={600} />
            <figcaption>Projeto da Tenka: {obra.name}</figcaption>
          </figure>
        )}
      />

      <Bloco titulo={c.problem.title}><p className="nt-grande">{c.problem.body}</p></Bloco>
      <Bloco titulo="O que entra no projeto."><Itens itens={c.includes.map((i) => ({ title: i.title, body: i.description }))} /></Bloco>
      <Passos titulo="Como fazemos." itens={c.process} />

      {c.regulation && (
        <Bloco titulo={`O que a ${c.regulation.code.split('—')[0].trim()} exige.`}>
          <p className="nt-grande">{c.regulation.scope}</p>
          <dl className="nt-ficha">
            {c.regulation.requirements.map((r) => <div key={r.label}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}
          </dl>
          {c.regulation.update && (
            <div className="nt-aviso"><h3>{c.regulation.update.title}</h3><p>{c.regulation.update.body}</p></div>
          )}
          {/* Limite explícito e visível: quem vende apoio a treinamento de norma não pode esconder isto. */}
          <div className="nt-aviso">
            <h3>O que a Tenka entrega e o que não entrega</h3>
            <p>{c.regulation.disclaimer}</p>
            <p>
              Dados normativos conferidos em {c.regulation.checkedAt}. As normas mudam de tempos em tempos: confirme a
              redação vigente no portal do Ministério do Trabalho e Emprego antes de planejar a capacitação.
            </p>
          </div>
        </Bloco>
      )}

      {c.sections?.map((s) => <Bloco key={s.title} titulo={s.title}><p>{s.body}</p></Bloco>)}

      {filhas.length > 0 && (
        <Bloco titulo="Ver em detalhe."><Atalhos itens={filhas.map((f) => ({ to: f.path, label: f.h1 }))} /></Bloco>
      )}

      {(objeto ? obra : outras.length > 0) && (
        <section className="nt-secao">
          <div className="nt-cabeca"><h2>Projetos da Tenka.</h2><Elo para="/projetos" className="nv-link">Ver todos</Elo></div>
          <Obras itens={(objeto ? [obra, ...outras] : outras).slice(0, 4)} />
        </section>
      )}

      {seo.faq && seo.faq.length > 0 && <Bloco titulo="Perguntas frequentes."><Duvidas itens={seo.faq} /></Bloco>}
      <Bloco titulo="Continue por aqui."><Atalhos itens={c.related} /></Bloco>
      <Final rota={rota} divisao={divisao} titulo="Vamos conversar sobre o seu caso?" />
    </Casca>
  );
}
