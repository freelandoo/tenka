import { useState } from 'react';
import { PLAN_CODES, siteWhatsappUrl } from '../../config/waOrigin';
import { trackContactClick } from '../../lib/analytics';
import { HOSTING, PLANS, formatBRL } from '../../pricing/plans';
import { routeFor } from '../../seo/routes';
import { Duvidas, Final } from '../Blocos';
import Casca from '../Casca';
import Elo from '../Elo';
import Opcoes from '../Opcoes';
import { VEZES, parcelar } from '../parcelas';
import { Atalhos, Bloco, Topo } from './Interna';

const MODOS = ['Mensalidade', 'Pagamento único'];

/** A resposta do site atual só conhece o pagamento único; aqui há dois modos. */
const PRIMEIRO_ANO = 'Quanto vou gastar no primeiro ano?';
const ano = (campo: 'anoMensal' | 'anoUnico') =>
  new Intl.ListFormat('pt-BR').format(PLANS.map((p) => `R$ ${parcelar(p.price)[campo]} no ${p.name}`));
const FAQ = (routeFor('/precos')?.faq ?? []).map((f) => f.question !== PRIMEIRO_ANO ? f : {
  ...f,
  answer: `Site e hospedagem, na mensalidade: ${ano('anoMensal')}. No pagamento único pelo Pix: ${ano('anoUnico')}. O domínio é registrado à parte.`,
});

export default function Precos() {
  const [modo, setModo] = useState(0);
  const mensalidade = modo === 0;
  return (
    <Casca divisao="tech" titulo="Preços">
      <Topo titulo={`Pague seu site por mês. Depois, só R$ ${HOSTING.monthly}.`}
        texto={`Por ${VEZES} meses, a mensalidade cobre a criação e a hospedagem. Do ${VEZES + 1}º mês em diante, o site está pago e fica só a hospedagem.`} />
      <section className="nt-secao nt-colada">
        <Opcoes legenda="Como você prefere pagar?" itens={MODOS} ativo={modo} escolher={setModo} />
        <ul className="nt-planos">
          {PLANS.map((p) => {
            const code = PLAN_CODES[p.id];
            const { parcela, total, mensal } = parcelar(p.price);
            const valor = mensalidade
              ? `R$ ${mensal} por mês nos ${VEZES} primeiros meses e depois R$ ${HOSTING.monthly} por mês`
              : `R$ ${formatBRL(p.price)} em pagamento único`;
            const message = `Olá! Vi o plano ${p.name}, de ${valor}, e quero saber se serve para a minha empresa.`;
            return (
              <li key={p.id} data-destaque={p.featured}>
                <h2>{p.name}</h2>
                <p>{p.tagline}</p>
                {mensalidade ? (
                  <>
                    <strong><small>R$</small> {mensal}<small> /mês</small></strong>
                    <p className="nt-parcela">nos {VEZES} primeiros meses</p>
                    <p className="nt-depois">A partir do {VEZES + 1}º mês, <b>só R$ {HOSTING.monthly} por mês</b></p>
                    <p className="nt-conta">
                      Site em {VEZES}x de R$&nbsp;{parcela} no cartão (total de R$&nbsp;{total}) + R$&nbsp;{HOSTING.monthly} de hospedagem.
                    </p>
                  </>
                ) : (
                  <>
                    <strong><small>R$</small> {formatBRL(p.price)}</strong>
                    <p className="nt-parcela">uma vez, no Pix</p>
                    <p className="nt-depois">A partir do 2º mês, <b>R$ {HOSTING.monthly} por mês</b></p>
                    <p className="nt-conta">A mensalidade do 2º mês em diante é a hospedagem. No cartão, o site sai por R$&nbsp;{total}, já com a taxa.</p>
                  </>
                )}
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
          <strong>Sobre a hospedagem:</strong> {HOSTING.perks.join('. ')}.
          <br />
          Projeto maior, loja ou integração é orçado depois de uma conversa.
          {mensalidade && ` As parcelas já têm a taxa do cartão. Se o Mercado Pago cobrar juros pelo parcelamento, eles aparecem antes de você confirmar.`}
        </p>
        <p className="nt-nota nt-miudo">
          O site é seu depois de pago. A hospedagem com a Tenka é opcional: se um dia você quiser cancelar ou levar o site
          para outra empresa, ele continua sendo seu. Para ficar no ar, todo site precisa de alguma hospedagem.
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
      <Bloco titulo="Antes de fechar."><Duvidas itens={FAQ} /></Bloco>
      <Final rota="/precos" divisao="tech" titulo="Ficou entre dois planos?" botao="Pedir ajuda para escolher" />
    </Casca>
  );
}
