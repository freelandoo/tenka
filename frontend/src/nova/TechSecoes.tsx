import { HOSTING, PLANS, formatBRL } from '../pricing/plans';
import { Duvidas, Final, Passos, Video } from './Blocos';
import Elo from './Elo';
import ObjetoVivo from './ObjetoVivo';
import Opcoes from './Opcoes';
import { COLISEU_ESTAGIOS, DUVIDAS, FRENTES, PASSOS } from './conteudoTech';
import { VEZES, parcelar } from './parcelas';
import { RAMOS } from './conteudo';
import type { Ramo } from './contrato';

/** Tudo que vem abaixo da abertura 3D da Tech. O ramo é o mesmo da bancada. */
export default function TechSecoes({ ramo, escolherRamo }: { ramo: Ramo; escolherRamo: (r: Ramo) => void }) {
  return (
    <>
      <section className="nt-secao" aria-labelledby="nt-frentes">
        <div className="nt-cabeca">
          <h2 id="nt-frentes">Três jeitos de ganhar tempo.</h2>
          <Opcoes
            legenda="Exemplos para"
            itens={RAMOS.map((r) => r.nome)}
            ativo={RAMOS.findIndex((r) => r.id === ramo)}
            escolher={(i) => escolherRamo(RAMOS[i].id)}
          />
        </div>
        <ul className="nt-frentes">
          {FRENTES.map((f) => (
            <li key={f.rota}>
              <h3>{f.titulo}</h3>
              <div>
                <p>{f.texto}</p>
                <Elo para={f.rota} className="nv-link">{f.link}</Elo>
              </div>
              {/* A chave refaz o nó: a entrada suave roda a cada troca de ramo. */}
              <p key={ramo} className="nt-exemplo">{f.exemplo[ramo]}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="nt-secao nt-escura nt-coliseu" aria-labelledby="nt-coliseu">
        <div className="nt-cabeca">
          <h2 id="nt-coliseu">Do primeiro WhatsApp até a catraca abrir.</h2>
          <p>
            A Academia Coliseu vivia entre planilha, sistema alugado e uma catraca que não conversava com nada.
            Juntamos tudo num sistema só.
          </p>
        </div>
        <div className="nt-duo">
          <Video arquivo="/portfolio/works/coliseu" descricao="Tela de entrada do Coliseu CRM, com o coliseu em linhas 3D girando" />
          <ol className="nt-estagios">
            {COLISEU_ESTAGIOS.map((e) => (
              <li key={e.nome}>
                <strong>{e.nome}</strong>
                <span>{e.texto}</span>
              </li>
            ))}
          </ol>
        </div>
        <div className="nt-duo nt-duo--objeto">
          <div>
            <p className="nt-destaque">
              A catraca reconhece o rosto do aluno em dia e abre. Se a internet cair, ela continua funcionando.
            </p>
            <Elo para="/projetos/sistema-coliseu" className="nv-link">Ver como fizemos o Coliseu</Elo>
          </div>
          <ObjetoVivo objeto="catraca" />
        </div>
      </section>

      <section className="nt-secao nt-escura nt-vivaar" aria-labelledby="nt-vivaar">
        <div className="nt-duo nt-duo--largo">
          <Video arquivo="/portfolio/works/vivaar" descricao="Site da VivaAr: o ar-condicionado se abre, a poeira sai e o ar volta limpo" />
          <div>
            <h2 id="nt-vivaar">Um site que mostra o serviço funcionando.</h2>
            <p>
              No site da VivaAr Climatização, o aparelho se abre, a poeira sai e o ar volta limpo conforme a pessoa
              rola a página.
            </p>
            <p>Por trás da animação, 15 páginas preparadas para o Google, com texto escrito só para a VivaAr.</p>
            <Elo para="/projetos/vivaar-climatizacao" className="nv-link">Ver como fizemos a VivaAr</Elo>
          </div>
        </div>
      </section>

      <Passos titulo="Como a gente trabalha." itens={PASSOS} />

      <section className="nt-secao nt-precos" aria-labelledby="nt-precos">
        <div>
          <h2 id="nt-precos">Quanto custa.</h2>
          <dl>
            {PLANS.map((p) => (
              <div key={p.id}>
                <dt>Site {p.name}<span>{p.tagline}</span></dt>
                <dd>R$ {parcelar(p.price).mensal}/mês<span>por {VEZES} meses, depois R$ {HOSTING.monthly}</span></dd>
              </div>
            ))}
            <div>
              <dt>Atendimento com IA e sistemas<span>Depende do que já existe e do que precisa se conectar.</span></dt>
              <dd>Sob orçamento</dd>
            </div>
          </dl>
          <p>A mensalidade já soma o site, em {VEZES}x no cartão, e a hospedagem. Também dá para pagar de uma vez, a partir de R$ {formatBRL(PLANS[0].price)}. O domínio é à parte.</p>
          <Elo para="/precos" className="nv-link">Comparar os planos</Elo>
        </div>
        <div>
          <h2>Dúvidas comuns.</h2>
          <Duvidas itens={DUVIDAS} />
        </div>
      </section>

      <Final rota="/tech" divisao="tech" titulo="O que mais toma seu tempo hoje?" />
    </>
  );
}
