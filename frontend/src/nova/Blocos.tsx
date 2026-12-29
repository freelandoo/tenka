import { useEffect, useRef, useState, type ReactNode } from 'react';
import { originFor, ownOrigin, siteWhatsappUrl } from '../config/waOrigin';
import { useInView } from '../hooks/useInView';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { trackContactClick } from '../lib/analytics';
import Elo from './Elo';

/** Gravação do projeto no ar. Baixa e toca só perto da tela; o botão pausa. */
export function Video({ arquivo, descricao }: { arquivo: string; descricao: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  const naTela = useInView(ref, { margin: '0px' });
  const reduzirMovimento = useReducedMotion();
  const [escolha, setEscolha] = useState<boolean | null>(null);
  const tocar = escolha ?? !reduzirMovimento;

  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    // O navegador pode recusar (economia de energia): fica a imagem de capa.
    // Sair da tela no meio do play também rejeita, mas isso não é recusa.
    if (naTela && tocar) v.play()?.catch((e: DOMException) => { if (e.name === 'NotAllowedError') setEscolha(false); });
    else v.pause();
  }, [naTela, tocar]);

  return (
    <figure className="nt-video">
      <video ref={ref} src={`${arquivo}.mp4`} poster={`${arquivo}.webp`} aria-label={descricao} width={960} height={600} preload="none" muted loop playsInline />
      <button type="button" onClick={() => setEscolha(!tocar)} aria-label={tocar ? 'Pausar vídeo' : 'Tocar vídeo'}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={tocar ? 'M7 5h3v14H7zM14 5h3v14h-3z' : 'M8 5v14l11-7z'} /></svg>
      </button>
    </figure>
  );
}

export function Imagens({ itens, className = '' }: { itens: { src: string; alt: string; caption?: string }[]; className?: string }) {
  return (
    <div className={`nt-imagens ${className}`} data-qtd={itens.length}>
      {itens.map((i) => (
        <figure key={i.src}>
          <img src={i.src} alt={i.alt} loading="lazy" decoding="async" />
          {i.caption && <figcaption>{i.caption}</figcaption>}
        </figure>
      ))}
    </div>
  );
}

export function Passos({ titulo, itens }: { titulo: string; itens: { title: string; description: string }[] }) {
  return (
    <section className="nt-secao">
      <h2>{titulo}</h2>
      <ol className="nt-passos">
        {itens.map((p) => (
          <li key={p.title}>
            <h3>{p.title}</h3>
            <p>{p.description}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

export function Duvidas({ itens }: { itens: { question: string; answer: string }[] }) {
  return (
    <div className="nt-duvidas">
      {itens.map((d) => (
        <details key={d.question} name="nt-duvidas">
          <summary>{d.question}</summary>
          <p>{d.answer}</p>
        </details>
      ))}
    </div>
  );
}

/** Lista grande de serviços: cada linha leva à página própria. */
export function Servicos({ titulo, itens }: { titulo: string; itens: { nome: string; texto: string; rota: string }[] }) {
  return (
    <section className="nt-secao">
      <div className="nt-cabeca"><h2>{titulo}</h2></div>
      <ul className="nt-servicos">
        {itens.map((s) => (
          <li key={s.rota}>
            <Elo para={s.rota}>
              <strong>{s.nome}</strong>
              <span>{s.texto}</span>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
            </Elo>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Botão de WhatsApp com o texto e o código de origem da página oficial. */
export function BotaoWhatsapp({ rota, children }: { rota: string; children: ReactNode }) {
  const origem = ownOrigin(rota) ?? originFor(rota);
  return (
    <a
      className="nv-botao"
      href={siteWhatsappUrl(origem)}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => trackContactClick('whatsapp', `nova_${origem.code}`, origem.code)}
    >
      {children}
    </a>
  );
}

export function Final({ rota, titulo, divisao, botao = 'Chamar no WhatsApp' }: {
  rota: string;
  titulo: string;
  divisao?: string;
  botao?: string;
}) {
  return (
    <section className="nt-secao nt-final">
      <h2>{titulo}</h2>
      <p>Conte pelo WhatsApp. A conversa é sem compromisso.</p>
      <div className="nv-acoes">
        <BotaoWhatsapp rota={rota}>{botao}</BotaoWhatsapp>
        <Elo para={divisao ? `/contato?divisao=${divisao}` : '/contato'} className="nv-link">Prefiro o formulário</Elo>
      </div>
    </section>
  );
}
