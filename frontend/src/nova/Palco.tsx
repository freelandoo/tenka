import { useEffect, useRef, useState } from 'react';
import { useDeviceCapability, type CapabilityTier } from '../components/animated-background/hooks/useDeviceCapability';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useInView } from '../hooks/useInView';
import type { Cena, Cenario, Controles, EventoCena, Nivel } from './contrato';

const NIVEIS: Record<CapabilityTier, Nivel> = { high: 'alto', mid: 'medio', low: 'baixo' };

interface Props {
  divisao: Cenario;
  controles: Controles;
  aoEvento: (evento: EventoCena) => void;
  aoFicarPronta: (pronta: boolean) => void;
  /** Seções abaixo da dobra: monta ao chegar perto e libera a placa de vídeo ao sair. */
  soPerto?: boolean;
}

/** Imagem estática primeiro; o 3D baixa quando o navegador folga e entra por cima. */
export default function Palco({ divisao, controles, aoEvento, aoFicarPronta, soPerto = false }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const cena = useRef<Cena | null>(null);
  const atual = useRef({ controles, aoEvento, aoFicarPronta });
  atual.current = { controles, aoEvento, aoFicarPronta };
  const reduzirMovimento = useReducedMotion();
  const { tier, webgl } = useDeviceCapability(false);
  const [viva, setViva] = useState(false);
  const perto = useInView(host, { margin: '300px' }) || !soPerto;

  useEffect(() => {
    const el = host.current;
    const rede = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (!el || !perto || !webgl || rede?.saveData) return;

    let cancelada = false;
    let visivel = true;
    const mudar = (v: boolean) => {
      setViva(v);
      atual.current.aoFicarPronta(v);
    };
    const pausar = () => cena.current?.pausar(!visivel || document.hidden);
    const observador = new IntersectionObserver(([e]) => {
      visivel = e.isIntersecting;
      pausar();
    });
    observador.observe(el);
    document.addEventListener('visibilitychange', pausar);

    const abrir = async () => {
      try {
        const { criarCena } = await import('./cena');
        if (cancelada) return;
        const nova = await criarCena(el, {
          divisao,
          nivel: NIVEIS[tier],
          reduzirMovimento,
          controles: atual.current.controles,
          aoEvento: (e) => {
            if (e.tipo === 'perdida') mudar(false);
            else atual.current.aoEvento(e);
          },
        });
        if (cancelada) return nova.destruir();
        cena.current = nova;
        // O visitante pode ter mexido nos botões enquanto a cena era montada.
        nova.definir(atual.current.controles);
        pausar();
        if (import.meta.env.DEV) (window as unknown as { __cena?: Cena }).__cena = nova;
        mudar(true);
      } catch (erro) {
        // A imagem estática já está na tela e os links funcionam.
        if (!cancelada) console.warn('Cena 3D indisponível', erro);
      }
    };
    // Safari não tem requestIdleCallback.
    const temIdle = 'requestIdleCallback' in window;
    const espera = temIdle ? requestIdleCallback(abrir, { timeout: 1200 }) : window.setTimeout(abrir, 200);

    return () => {
      cancelada = true;
      if (temIdle) cancelIdleCallback(espera);
      else clearTimeout(espera);
      observador.disconnect();
      document.removeEventListener('visibilitychange', pausar);
      cena.current?.destruir();
      cena.current = null;
      mudar(false);
    };
  }, [divisao, tier, webgl, reduzirMovimento, perto]);

  useEffect(() => cena.current?.definir(controles), [controles]);

  return (
    <div className="nv-palco" data-viva={viva}>
      <img className="nv-estatica" src={`/nova/${divisao}.webp`} alt="" width={1100} height={800}
        fetchPriority={soPerto ? 'auto' : 'high'} loading={soPerto ? 'lazy' : 'eager'} />
      <div className="nv-cena" ref={host} aria-hidden="true" />
    </div>
  );
}
