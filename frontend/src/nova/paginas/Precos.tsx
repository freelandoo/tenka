import { HOSTING } from '../../pricing/plans';
import { routeFor } from '../../seo/routes';
import { Duvidas, Final } from '../Blocos';
import Casca from '../Casca';
import Elo from '../Elo';
import Planos from '../Planos';
import { VEZES } from '../parcelas';
import { Atalhos, Bloco, Topo } from './Interna';

const FAQ = routeFor('/precos')?.faq ?? [];

export default function Precos() {
  return (
    <Casca divisao="tech">
      <Topo titulo={`Pague seu site por mês. Depois, só R$ ${HOSTING.monthly}.`}
        texto={`Por ${VEZES} meses, a mensalidade cobre a criação e a hospedagem. Do ${VEZES + 1}º mês em diante, o site está pago e fica só a hospedagem.`} />
      <section className="nt-secao nt-colada">
        <Planos />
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
