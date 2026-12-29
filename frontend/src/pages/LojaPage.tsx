import type { ReactNode } from 'react';
import { Final } from '../nova/Blocos';
import Casca from '../nova/Casca';
import { Topo } from '../nova/paginas/Interna';
import Planos from '../nova/Planos';
import ProductCard from '../store/ProductCard';
import { StoreStage } from '../store/media';
import { cart } from '../store/cart';
import CartDrawer from '../store/CartDrawer';
import CustomProducts from '../store/CustomProducts';
import { StoreStatusProvider, cartDrawer, useStoreStatus } from '../store/status';
import { DEPOSIT_PRODUCTS, GMN, SITE_SUBSCRIPTIONS } from '../store/catalog';
import '../tabloid/tabloid.css';
import '../pricing/precos.css';
import '../store/store.css';

/** Diz como se paga — e só promete cartão quando o back confirma o checkout ligado. */
function PaymentNote() {
  const { payments } = useStoreStatus();
  return (
    <>
      {payments
        ? 'Pague pelo Mercado Pago, no Pix à vista ou no cartão em até 6x. A mensalidade é no cartão.'
        : 'Por enquanto, cada item fecha pelo WhatsApp. O pagamento on-line pelo Mercado Pago está chegando.'}
    </>
  );
}

/** Botão do carrinho; com o checkout desligado, `Planos` fica com o do WhatsApp. */
function PlanosDaLoja() {
  const { payments, purchasable } = useStoreStatus();
  return (
    <Planos
      comprar={(p, mensalidade) => payments && purchasable.has(`site-${p.id}`) && (
        <button type="button" className="nv-botao" onClick={() => { cart.add(`site-${p.id}`); cartDrawer.metodo = mensalidade ? 'card' : 'pix'; cartDrawer.set(true); }}>
          Quero o {p.name}
        </button>
      )}
    />
  );
}

function Prateleira({ id, titulo, texto, children }: { id: string; titulo: string; texto: string; children: ReactNode }) {
  return (
    <section id={id} className="pc-section">
      <header className="pc-section__head">
        <h2 className="tf-display pc-section__title">{titulo}</h2>
        <p className="pc-section__lead">{texto}</p>
      </header>
      {children}
    </section>
  );
}

/** `/loja`: vitrine com preço e carrinho. */
export default function LojaPage() {
  return (
    <StoreStatusProvider>
      <StoreStage>
        <Casca divisao="tech">
          <Topo
            titulo="Escolha, e a gente coloca no ar."
            texto={<>Sites com preço fechado, o seu perfil no Google cuidado todo mês e o primeiro passo dos projetos sob medida. <PaymentNote /></>}
          />
          <section className="nt-secao nt-colada" id="sites">
            <PlanosDaLoja />
          </section>
          <div className="tf-root pc lj" data-division="tech">
            <Prateleira id="hospedagem" titulo="Hospedagem com ou sem Google." texto="A hospedagem já está na conta dos sites acima. Se quiser, troque pela que também cuida do seu perfil no Google.">
              <div className="lj-grid lj-grid--2">
                {SITE_SUBSCRIPTIONS.map((product) => <ProductCard key={product.slug} product={product} compact />)}
              </div>
            </Prateleira>
            <Prateleira
              id="google"
              titulo="Seja achado no mapa."
              texto="Já tem site? O acompanhamento do Google sai avulso. Junto com um site nosso, entra na mensalidade de R$ 99,90."
            >
              <div className="lj-grid lj-grid--wide"><ProductCard product={GMN} /></div>
            </Prateleira>
            <Prateleira
              id="sob-medida"
              titulo="Comece pelo briefing."
              texto="Projeto grande começa com um sinal de briefing, abatido do valor final. O resto vai para orçamento."
            >
              <div className="lj-grid lj-grid--4">
                {DEPOSIT_PRODUCTS.map((product) => <ProductCard key={product.slug} product={product} compact />)}
              </div>
            </Prateleira>
            <CustomProducts />
            {/* dentro do .tf-root: é onde moram as variáveis de cor */}
            <CartDrawer />
          </div>
          <Final rota="/loja" titulo="Não achou o seu?" divisao="tech" />
        </Casca>
      </StoreStage>
    </StoreStatusProvider>
  );
}
