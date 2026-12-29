import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { CONTACT_EMAIL, LOCATION_LINE, PHONE_DISPLAY, PHONE_E164 } from '../config/contact';
import { originFor, siteWhatsappUrl } from '../config/waOrigin';
import { useInView } from '../hooks/useInView';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { trackContactClick } from '../lib/analytics';
import { HOSTING, PLANS, formatBRL } from '../pricing/plans';
import Opcoes from './Opcoes';
import { COLISEU_ESTAGIOS, DUVIDAS, FRENTES, PASSOS } from './conteudoTech';
import { RAMOS } from './conteudo';
import type { Ramo } from './contrato';
import './tech-secoes.css';

const WHATSAPP = originFor('/tech');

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
                <Link to={f.rota} className="nv-link">{f.link}</Link>
              </div>
              {/* A chave refaz o nó: a entrada suave roda a cada troca de ramo. */}
              <p key={ramo} className="nt-exemplo">{f.exemplo[ramo]}</p>
            </li>
          ))}
        </ul>
      </section>

      <section className="nt-secao nt-coliseu" aria-labelledby="nt-coliseu">
        <div className="nt-cabeca">
          <h2 id="nt-coliseu">Do primeiro WhatsApp até a catraca abrir.</h2>
          <p>
            A Academia Coliseu vivia entre planilha, sistema alugado e uma catraca que não conversava com nada.
            Juntamos tudo num sistema só.
          </p>
        </div>
        <div className="nt-duo">
          <Video nome="coliseu" descricao="Tela de entrada do Coliseu CRM, com o coliseu em linhas 3D girando" />
          <ol className="nt-estagios">
            {COLISEU_ESTAGIOS.map((e) => (
              <li key={e.nome}>
                <strong>{e.nome}</strong>
                <span>{e.texto}</span>
              </li>
            ))}
          </ol>
        </div>
        <p className="nt-destaque">
          A catraca reconhece o rosto do aluno em dia e abre. Se a internet cair, ela continua funcionando.
        </p>
        <Link to="/projetos/sistema-coliseu" className="nv-link">Ver como fizemos o Coliseu</Link>
      </section>

      <section className="nt-secao nt-vivaar" aria-labelledby="nt-vivaar">
        <div className="nt-duo nt-duo--largo">
          <Video nome="vivaar" descricao="Site da VivaAr: o ar-condicionado se abre, a poeira sai e o ar volta limpo" />
          <div>
            <h2 id="nt-vivaar">Um site que mostra o serviço funcionando.</h2>
            <p>
              No site da VivaAr Climatização, o aparelho se abre, a poeira sai e o ar volta limpo conforme a pessoa
              rola a página.
            </p>
            <p>Por trás da animação, 15 páginas preparadas para o Google, com texto escrito só para a VivaAr.</p>
            <Link to="/projetos/vivaar-climatizacao" className="nv-link">Ver como fizemos a VivaAr</Link>
          </div>
        </div>
      </section>

      <section className="nt-secao" aria-labelledby="nt-passos">
        <h2 id="nt-passos">Como a gente trabalha.</h2>
        <ol className="nt-passos">
          {PASSOS.map((p) => (
            <li key={p.nome}>
              <h3>{p.nome}</h3>
              <p>{p.texto}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="nt-secao nt-precos" aria-labelledby="nt-precos">
        <div>
          <h2 id="nt-precos">Quanto custa.</h2>
          <dl>
            {PLANS.map((p) => (
              <div key={p.id}>
                <dt>Site {p.name}<span>{p.tagline}</span></dt>
                <dd>R$ {formatBRL(p.price)}</dd>
              </div>
            ))}
            <div>
              <dt>Atendimento com IA e sistemas<span>Depende do que já existe e do que precisa se conectar.</span></dt>
              <dd>Sob orçamento</dd>
            </div>
          </dl>
          <p>Sites têm mais R$ {HOSTING.monthly} por mês de hospedagem. O domínio é à parte.</p>
          <Link to="/precos" className="nv-link">Comparar os planos</Link>
        </div>
        <div>
          <h2>Dúvidas comuns.</h2>
          {DUVIDAS.map((d) => (
            <details key={d.question} name="nt-duvidas">
              <summary>{d.question}</summary>
              <p>{d.answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="nt-secao nt-final" aria-labelledby="nt-final">
        <h2 id="nt-final">O que mais toma seu tempo hoje?</h2>
        <p>Conte pelo WhatsApp. A conversa é sem compromisso.</p>
        <div className="nv-acoes">
          <a
            className="nv-botao"
            href={siteWhatsappUrl(WHATSAPP)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackContactClick('whatsapp', 'nova_tech_final', WHATSAPP.code)}
          >
            Chamar no WhatsApp
          </a>
          <Link to="/contato?divisao=tech" className="nv-link">Prefiro o formulário</Link>
        </div>
      </section>

      <footer className="nt-rodape">
        <address>
          <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          <a href={`tel:${PHONE_E164}`}>{PHONE_DISPLAY}</a>
          <span>{LOCATION_LINE}. Atendimento online para todo o país.</span>
        </address>
        <nav aria-label="Rodapé">
          <Link to="/sobre">Sobre</Link>
          <Link to="/projetos">Projetos</Link>
          <Link to="/precos">Preços</Link>
          <Link to="/politica-de-privacidade">Privacidade</Link>
        </nav>
      </footer>
    </>
  );
}

/** Gravação do projeto no ar. Baixa e toca só perto da tela; o botão pausa. */
function Video({ nome, descricao }: { nome: string; descricao: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const naTela = useInView(ref, { margin: '0px' });
  const reduzirMovimento = useReducedMotion();
  const [escolha, setEscolha] = useState<boolean | null>(null);
  const tocar = escolha ?? !reduzirMovimento;

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    // O navegador pode recusar (economia de energia): fica a imagem de capa.
    if (naTela && tocar) v.play()?.catch(() => setEscolha(false));
    else v.pause();
  }, [naTela, tocar]);

  return (
    <figure className="nt-video">
      <video
        ref={ref}
        src={`/portfolio/works/${nome}.mp4`}
        poster={`/portfolio/works/${nome}.webp`}
        aria-label={descricao}
        width={960}
        height={600}
        preload="none"
        muted
        loop
        playsInline
      />
      <button type="button" onClick={() => setEscolha(!tocar)} aria-label={tocar ? 'Pausar vídeo' : 'Tocar vídeo'}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={tocar ? 'M7 5h3v14H7zM14 5h3v14h-3z' : 'M8 5v14l11-7z'} /></svg>
      </button>
    </figure>
  );
}
