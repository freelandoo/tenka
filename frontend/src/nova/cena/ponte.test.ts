import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONTROLES_INICIAIS, type Estatisticas } from '../contrato';
import { criarCena } from './index';
import type { Entrada, Saida } from './protocolo';

const iniciar = vi.hoisted(() => vi.fn());
vi.mock('./motor', () => ({ iniciar }));
const estatisticas: Estatisticas = { chamadas: 20, triangulos: 300, quadros: 1, dpr: 1, geometrias: 5, texturas: 2 };
const opcoes = {
  divisao: 'group', nivel: 'baixo', controles: CONTROLES_INICIAIS, reduzirMovimento: true, aoEvento: vi.fn(),
} as const;

let host: HTMLDivElement, worker: Trabalhador;
class Trabalhador {
  mensagens: Entrada[] = [];
  onmessage?: (e: { data: Saida }) => void;
  terminate = vi.fn();
  constructor() { worker = this; }
  postMessage(msg: Entrada) { this.mensagens.push(msg); }
  responder(data: Saida) { this.onmessage?.({ data }); }
}
const transferir = vi.fn(() => ({}));
const original = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'transferControlToOffscreen');

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  vi.stubGlobal('Worker', Trabalhador);
  vi.stubGlobal('OffscreenCanvas', class {});
  Object.defineProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen', { configurable: true, value: transferir });
});
afterEach(() => {
  host.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  if (original) Object.defineProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen', original);
  else Reflect.deleteProperty(HTMLCanvasElement.prototype, 'transferControlToOffscreen');
});

it('aguarda o quadro, conserva as estatísticas e espera o descarte antes de terminar', async () => {
  const promessa = criarCena(host, opcoes);
  expect(host.childElementCount).toBe(0);
  worker.responder({ tipo: 'quadro', estatisticas });
  const cena = await promessa;
  cena.definir({ foco: 'tech' });
  worker.responder({ tipo: 'quadro', estatisticas: { ...estatisticas, quadros: 2 } });
  expect(cena.estatisticas().quadros).toBe(2);
  cena.destruir();
  expect(worker.mensagens.map(m => m.tipo)).toEqual(['criar', 'definir', 'destruir']);
  expect(worker.terminate).not.toHaveBeenCalled();
  worker.responder({ tipo: 'destruida' });
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(host.childElementCount).toBe(0);
});

it('na falha inicial, usa o motor na página com outro canvas', async () => {
  const destruir = vi.fn();
  iniciar.mockResolvedValueOnce({ estatisticas: () => estatisticas, pausar: vi.fn(), destruir });
  const promessa = criarCena(host, opcoes);
  worker.responder({ tipo: 'falha', motivo: 'WebGL2 indisponível' });
  worker.responder({ tipo: 'destruida' });
  const cena = await promessa;
  const canvas = iniciar.mock.calls[0][0].canvas;
  expect(canvas).toBe(host.firstChild);
  expect(canvas).not.toBe(transferir.mock.contexts[0]);
  expect(opcoes.aoEvento).not.toHaveBeenCalled();
  cena.destruir();
  await Promise.resolve();
  expect(destruir).toHaveBeenCalledOnce();
});

it('emite perda uma vez e descarta mensagens atrasadas', async () => {
  const promessa = criarCena(host, opcoes);
  worker.responder({ tipo: 'quadro', estatisticas });
  const cena = await promessa;
  for (let i = 0; i < 2; i++) worker.responder({ tipo: 'evento', evento: { tipo: 'perdida' } });
  cena.destruir();
  worker.responder({ tipo: 'destruida' });
  expect(opcoes.aoEvento).toHaveBeenCalledExactlyOnceWith({ tipo: 'perdida' });
});

it('cancela uma montagem quando o host sai da página', async () => {
  const promessa = criarCena(host, opcoes);
  host.remove();
  await expect(promessa).rejects.toMatchObject({ name: 'AbortError' });
  expect(worker.mensagens.map(m => m.tipo)).toEqual(['criar', 'destruir']);
  worker.responder({ tipo: 'destruida' });
  expect(iniciar).not.toHaveBeenCalled();
});

it('agrupa movimento e clique no mesmo quadro, com posição normalizada', async () => {
  const agendar = vi.fn((_cb: FrameRequestCallback) => 1);
  vi.stubGlobal('requestAnimationFrame', agendar);
  const promessa = criarCena(host, opcoes);
  worker.responder({ tipo: 'quadro', estatisticas });
  const cena = await promessa;
  const canvas = host.querySelector('canvas')!;
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 20, 100, 100));
  for (const tipo of ['pointermove', 'pointermove', 'click'])
    canvas.dispatchEvent(new MouseEvent(tipo, { clientX: 85, clientY: 45 }));
  expect(agendar).toHaveBeenCalledOnce();
  agendar.mock.calls[0][0](1);
  const p = { x: .5, y: .5 };
  expect(worker.mensagens[1]).toEqual({ tipo: 'ponteiro', dados: { posicao: p, clique: p } });
  worker.responder({ tipo: 'evento', evento: { tipo: 'foco', divisao: 'tech' } });
  expect(canvas.style.cursor).toBe('pointer');
  cena.destruir();
  worker.responder({ tipo: 'destruida' });
});
