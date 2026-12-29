import { PLAN_CODES, siteWhatsappUrl } from '../../config/waOrigin';
import { trackContactClick } from '../../lib/analytics';
import { HOSTING, PLANS, formatBRL } from '../../pricing/plans';
import { routeFor } from '../../seo/routes';
import { Duvidas, Final } from '../Blocos';
import Casca from '../Casca';
import Elo from '../Elo';
import { Atalhos, Bloco, Topo } from './Interna';

export default function Precos() {
  return (
    <Casca divisao="tech" titulo="Preços">
      <Topo titulo="Três preços de site. Tudo à vista." texto="Escolha pelo que o seu site precisa fazer. Projeto maior, loja ou integração é orçado depois de uma conversa." />
      <section className="nt-secao nt-colada">
        <ul className="nt-planos">
          {PLANS.map((p) => {
            const code = PLAN_CODES[p.id];
            const message = `Olá! Vi o plano ${p.name}, de R$ ${formatBRL(p.price)}, e quero saber se serve para a minha empresa.`;
            return (
              <li key={p.id} data-destaque={p.featured}>
                <h2>{p.name}</h2>
                <p>{p.tagline}</p>
                <strong><small>R$</small> {formatBRL(p.price)}</strong>
                <ul className="nt-lista">{p.features.map((f) => <li key={f}>{f}</li>)}</ul>
                <a
                  className="nv-botao"
                  href={siteWhatsappUrl({ code, message })}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => trackContactClick('whatsapp', `nova_${code}`, code)}
                >
                  Quero o {p.name}
                </a>
              </li>
            );
          })}
        </ul>
        <p className="nt-nota">
          <strong>Mais R$ {HOSTING.monthly} por mês de hospedagem.</strong> {HOSTING.perks.join('. ')}.
        </p>
      </section>
      <Bloco titulo="Seu projeto é maior?">
        <p className="nt-grande">
          Um site com página para cada serviço é feito sob orçamento, como os que criamos para empresas de climatização e
          para uma desentupidora.
        </p>
        <Atalhos
          itens={[
            { to: '/tech/sites/climatizacao', label: 'Sites para climatização' },
            { to: '/tech/sites/desentupidora', label: 'Sites para desentupidora' },
            { to: '/guias/sites/quanto-custa-um-site', label: 'Comparar preços do mercado' },
          ]}
        />
        <Elo para="/projetos" className="nv-link">Ver projetos no ar</Elo>
      </Bloco>
      <Bloco titulo="Antes de fechar."><Duvidas itens={routeFor('/precos')?.faq ?? []} /></Bloco>
      <Final rota="/precos" divisao="tech" titulo="Ficou entre dois planos?" botao="Pedir ajuda para escolher" />
    </Casca>
  );
}
