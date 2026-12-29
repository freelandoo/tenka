import { useState, type ReactNode } from 'react';
import { PLAN_CODES, siteWhatsappUrl } from '../config/waOrigin';
import { trackContactClick } from '../lib/analytics';
import { HOSTING, PLANS, formatBRL, type Plan } from '../pricing/plans';
import Opcoes from './Opcoes';
import { VEZES, parcelar } from './parcelas';

const MODOS = ['Mensalidade', 'Pagamento único'];

/**
 * A tabela de preço de site, igual em qualquer página que mostre os planos.
 * `comprar` troca o botão do WhatsApp (a loja usa o carrinho quando ele está ligado).
 */
export default function Planos({ comprar }: { comprar?: (p: Plan, mensalidade: boolean) => ReactNode }) {
  const [modo, setModo] = useState(0);
  const mensalidade = modo === 0;
  return (
    <>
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
              {comprar?.(p, mensalidade) || (
                <a
                  className="nv-botao"
                  href={siteWhatsappUrl({ code, message })}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => trackContactClick('whatsapp', `nova_${code}`, code)}
                >
                  Quero o {p.name}
                </a>
              )}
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
    </>
  );
}
