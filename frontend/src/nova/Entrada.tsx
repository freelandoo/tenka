import { Suspense, useEffect, useState, type CSSProperties } from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { lazyWithRetry } from '../lib/lazyWithRetry';
import Logo from './Logo';
import { CORES, type Divisao } from './contrato';
import './Entrada.css';

const NovaRotas = lazyWithRetry(() => import('./NovaRotas'));

/** Tempo para o símbolo se montar uma vez; a cena 3D já vai carregando por baixo. */
const MONTAGEM = 950;

/** Só monta quando tudo dentro do Suspense chegou. */
function Chegou({ avisar }: { avisar: () => void }) {
  useEffect(avisar, [avisar]);
  return null;
}

/** Porta de `/novo/*`: mostra o logo se montando até a primeira página estar pronta. */
export default function Entrada() {
  const parado = useReducedMotion();
  const [chegou, setChegou] = useState(false);
  const [montou, setMontou] = useState(false);
  const [divisao] = useState<Divisao>(() => {
    const d = window.location.pathname.split('/')[2] as Divisao;
    return Object.hasOwn(CORES, d) ? d : 'group';
  });
  const [avisar] = useState(() => () => setChegou(true));

  useEffect(() => {
    const t = window.setTimeout(() => setMontou(true), MONTAGEM);
    return () => clearTimeout(t);
  }, []);

  const saindo = chegou && (montou || parado);
  const { cor, fundo } = CORES[divisao];
  return (
    <>
      <Suspense fallback={<div style={{ minHeight: '100dvh', background: fundo }} />}>
        <NovaRotas />
        <Chegou avisar={avisar} />
      </Suspense>
      <div
        className="nv-entrada"
        data-saindo={saindo}
        role="status"
        aria-label={saindo ? undefined : 'Carregando'}
        style={{ '--nv-logo': cor, '--nv-fundo': fundo, '--nv-letra': divisao === 'games' ? '#fff6ec' : '#1b1613' } as CSSProperties}
      >
        <Logo divisao={divisao} />
      </div>
    </>
  );
}
