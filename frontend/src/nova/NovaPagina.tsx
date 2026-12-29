import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Casca from './Casca';
import Elo from './Elo';
import GamesSecoes from './GamesSecoes';
import GroupSecoes from './GroupSecoes';
import Opcoes from './Opcoes';
import Palco from './Palco';
import StudiosSecoes from './StudiosSecoes';
import TechSecoes from './TechSecoes';
import { ABERTURAS, DIVISOES, ETAPAS, RAMOS, ROTAS } from './conteudo';
import { CONTROLES_INICIAIS, CORES, type Controles, type Divisao, type EventoCena } from './contrato';

type Definir = (parcial: Partial<Controles>) => void;

export default function NovaPagina({ divisao }: { divisao: Divisao }) {
  const navegar = useNavigate();
  const [controles, setControles] = useState(CONTROLES_INICIAIS);
  const [placar, setPlacar] = useState({ entregues: 0, total: 3 });
  const [pronta, setPronta] = useState(false);
  const definir = useCallback<Definir>((p) => setControles((c) => ({ ...c, ...p })), []);
  const abertura = ABERTURAS[divisao];

  const aoEvento = useCallback(
    (e: EventoCena) => {
      if (e.tipo === 'foco') definir({ foco: e.divisao });
      if (e.tipo === 'escolha') navegar(ROTAS[e.divisao]);
      if (e.tipo === 'placar') setPlacar({ entregues: e.entregues, total: e.total });
    },
    [definir, navegar],
  );

  return (
    <Casca divisao={divisao} jogando={controles.jogando}>
        <section className="nv-abertura">
          <div className="nv-texto">
            <h1>
              {abertura.titulo.map((t) => (
                <span key={t.texto} className={t.cor ? 'nv-cor' : undefined}>{t.texto} </span>
              ))}
            </h1>
            <p>{abertura.apoio}</p>
            {divisao !== 'group' && (
              <div className="nv-acoes">
                <Elo para={`/contato?divisao=${divisao}`} className="nv-botao">{abertura.acao}</Elo>
                <Elo para="/projetos" className="nv-link">Ver projetos</Elo>
              </div>
            )}
          </div>

          <div className="nv-experiencia">
            <div className="nv-moldura">
              <Palco key={divisao} divisao={divisao} controles={controles} aoEvento={aoEvento} aoFicarPronta={setPronta} />
              {divisao === 'tech' && pronta && <Divisor valor={controles.divisor} definir={definir} />}
            </div>
            {divisao === 'group' && <Portas foco={controles.foco} definir={definir} />}
            {divisao !== 'group' && (
              <div className="nv-controles">
                {pronta && divisao === 'tech' && (
                  <Opcoes
                    legenda="Veja no seu ramo"
                    itens={RAMOS.map((r) => r.nome)}
                    ativo={RAMOS.findIndex((r) => r.id === controles.ramo)}
                    escolher={(i) => definir({ ramo: RAMOS[i].id })}
                  />
                )}
                {pronta && divisao === 'studios' && (
                  <>
                    <Opcoes legenda="Etapa" itens={ETAPAS} ativo={controles.etapa} escolher={(etapa) => definir({ etapa })} />
                    <button type="button" className="nv-secundario" onClick={() => definir({ semente: controles.semente + 1 })}>
                      Criar outra embalagem
                    </button>
                  </>
                )}
                {pronta && divisao === 'games' && (
                  <Jogo
                    controles={controles}
                    placar={placar}
                    definir={definir}
                    novoGalpao={() => {
                      setPlacar({ entregues: 0, total: placar.total });
                      definir({ semente: controles.semente + 1, comando: { x: 0, y: 0 } });
                    }}
                  />
                )}
              </div>
            )}
          </div>
        </section>
        {divisao === 'tech' && <TechSecoes ramo={controles.ramo} escolherRamo={(ramo) => definir({ ramo })} />}
        {divisao === 'studios' && <StudiosSecoes />}
        {divisao === 'games' && <GamesSecoes />}
        {divisao === 'group' && <GroupSecoes />}
    </Casca>
  );
}

function Portas({ foco, definir }: { foco: Controles['foco']; definir: Definir }) {
  return (
    <ul className="nv-portas">
      {DIVISOES.map((d) => (
        <li key={d.id} style={{ '--nv-porta': CORES[d.id].cor } as CSSProperties}>
          <Link
            to={ROTAS[d.id]}
            data-ativa={foco === d.id}
            onPointerEnter={() => definir({ foco: d.id })}
            onPointerLeave={() => definir({ foco: null })}
            onFocus={() => definir({ foco: d.id })}
            onBlur={() => definir({ foco: null })}
          >
            <strong>{d.nome}</strong>
            <span>{d.linha}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Um range nativo por cima da cena: arrasto, toque e setas do teclado já vêm prontos. */
function Divisor({ valor, definir }: { valor: number; definir: Definir }) {
  return (
    <div className="nv-divisor" style={{ '--nv-x': `${valor * 100}%` } as CSSProperties}>
      <input
        type="range"
        min={6}
        max={94}
        value={Math.round(valor * 100)}
        aria-label="Comparar antes e depois"
        aria-valuetext={`${100 - Math.round(valor * 100)}% depois`}
        onChange={(e) => definir({ divisor: Number(e.target.value) / 100 })}
      />
      <i aria-hidden="true"><b /></i>
      <span aria-hidden="true">Antes</span>
      <span aria-hidden="true">Depois</span>
    </div>
  );
}

const TECLAS: Record<string, [number, number]> = {
  ArrowUp: [0, 1], KeyW: [0, 1],
  ArrowDown: [0, -1], KeyS: [0, -1],
  ArrowLeft: [-1, 0], KeyA: [-1, 0],
  ArrowRight: [1, 0], KeyD: [1, 0],
};
const SETAS = [
  { tecla: 'ArrowLeft', nome: 'Ir para a esquerda' },
  { tecla: 'ArrowUp', nome: 'Ir para cima' },
  { tecla: 'ArrowDown', nome: 'Ir para baixo' },
  { tecla: 'ArrowRight', nome: 'Ir para a direita' },
];

function Jogo({ controles, placar, definir, novoGalpao }: {
  controles: Controles;
  placar: { entregues: number; total: number };
  definir: Definir;
  novoGalpao: () => void;
}) {
  const { jogando } = controles;
  const [apertadas] = useState(() => new Set<string>());

  const mover = useCallback(
    (tecla: string, desce: boolean) => {
      if (desce) apertadas.add(tecla);
      else apertadas.delete(tecla);
      let x = 0;
      let y = 0;
      for (const t of apertadas) {
        x += TECLAS[t][0];
        y += TECLAS[t][1];
      }
      const lim = (n: number) => Math.max(-1, Math.min(1, n));
      definir({ comando: { x: lim(x), y: lim(y) } });
    },
    [apertadas, definir],
  );

  const parar = useCallback(() => {
    apertadas.clear();
    definir({ comando: { x: 0, y: 0 } });
  }, [apertadas, definir]);

  useEffect(() => {
    if (!jogando) return;
    const tecla = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        parar();
        definir({ jogando: false });
      }
      if (!(e.code in TECLAS)) return;
      e.preventDefault();
      if (!e.repeat) mover(e.code, e.type === 'keydown');
    };
    window.addEventListener('keydown', tecla);
    window.addEventListener('keyup', tecla);
    // Trocar de aba com a tecla apertada deixaria a empilhadeira andando sozinha.
    window.addEventListener('blur', parar);
    return () => {
      window.removeEventListener('keydown', tecla);
      window.removeEventListener('keyup', tecla);
      window.removeEventListener('blur', parar);
    };
  }, [jogando, definir, mover, parar]);

  const fim = placar.entregues >= placar.total;
  if (!jogando) {
    return (
      <button type="button" className="nv-jogar" onClick={() => definir({ jogando: true })}>
        Dirigir a empilhadeira
      </button>
    );
  }
  return (
    <div className="nv-jogo">
      <p role="status">
        {fim ? 'Turno concluído. ' : 'Leve as caixas até as áreas iluminadas. '}
        <strong>{placar.entregues} de {placar.total}</strong>
      </p>
      <div className="nv-setas" role="group" aria-label="Direção">
        {SETAS.map((s) => (
          <button
            key={s.tecla}
            type="button"
            aria-label={s.nome}
            data-seta={s.tecla}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              mover(s.tecla, true);
            }}
            onPointerUp={() => mover(s.tecla, false)}
            onPointerCancel={() => mover(s.tecla, false)}
            onContextMenu={(e) => e.preventDefault()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M6 11l6-6 6 6" /></svg>
          </button>
        ))}
      </div>
      <div className="nv-jogo-acoes">
        <button type="button" className="nv-secundario" onClick={novoGalpao}>Gerar outro galpão</button>
        <button type="button" className="nv-secundario" onClick={() => { parar(); definir({ jogando: false }); }}>Sair</button>
      </div>
    </div>
  );
}
