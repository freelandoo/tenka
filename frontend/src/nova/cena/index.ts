import type { Cena, CriarCena, Estatisticas, EventoCena } from '../contrato';
import { executor } from './executor';
import type { Entrada, Medidas, Ponteiro, Saida } from './protocolo';

const montagens = new WeakMap<HTMLElement, () => void>();

function observarPonteiro(canvas: HTMLCanvasElement, enviar: (msg: Entrada) => void, signal: AbortSignal) {
  let quadro = 0;
  const dados: Ponteiro = { posicao: null };
  function agendar() {
    if (quadro) return;
    quadro = requestAnimationFrame(() => {
      quadro = 0;
      enviar({ tipo: 'ponteiro', dados: { ...dados } });
      delete dados.clique;
    });
  }
  function apontar(e: MouseEvent) {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    dados.posicao = { x: (e.clientX - r.left) * 2 / r.width - 1, y: 1 - (e.clientY - r.top) * 2 / r.height };
    if (e.type === 'click') dados.clique = dados.posicao;
    agendar();
  }
  function sair() {
    dados.posicao = null;
    agendar();
  }
  canvas.addEventListener('pointermove', apontar, { signal });
  canvas.addEventListener('click', apontar, { signal });
  canvas.addEventListener('pointerleave', sair, { signal });
  canvas.addEventListener('pointercancel', sair, { signal });
  signal.addEventListener('abort', () => cancelAnimationFrame(quadro), { once: true });
}

function encerrar(worker: Worker) {
  // A confirmação só sai depois de dispose/forceContextLoss. O prazo cobre scripts
  // que falharam antes de instalar o receptor ou um driver que não responde.
  const prazo = setTimeout(terminar, 4000);
  function terminar() {
    clearTimeout(prazo);
    worker.terminate();
  }
  worker.onmessage = ({ data }: MessageEvent<Saida>) => {
    if (data.tipo === 'destruida') terminar();
  };
  worker.onerror = worker.onmessageerror = terminar;
  try { worker.postMessage({ tipo: 'destruir' }); } catch { terminar(); }
}

export const criarCena: CriarCena = (host, op) => {
  montagens.get(host)?.();
  const { aoEvento, ...opcoes } = op;
  const vida = new AbortController();
  const { signal } = vida;
  let resolver!: (cena: Cena) => void, rejeitar!: (erro: unknown) => void;
  const pronta = new Promise<Cena>((resolve, reject) => { resolver = resolve; rejeitar = reject; });
  let canvas: HTMLCanvasElement;
  let worker: Worker | undefined;
  let local: ReturnType<typeof executor> | undefined;
  let ultimas: Estatisticas | undefined;
  let pausada = false;
  let medidas = medir();
  let prazo: ReturnType<typeof setTimeout> | undefined;
  const tamanho = new ResizeObserver(redimensionar);
  const remocao = new MutationObserver(() => {
    if (!host.isConnected) destruir();
  });

  function medir(): Medidas {
    return {
      largura: Math.max(1, host.clientWidth), altura: Math.max(1, host.clientHeight),
      dpr: window.devicePixelRatio || 1,
    };
  }
  function enviar(msg: Entrada) {
    if (signal.aborted) return;
    if (worker) worker.postMessage(msg);
    else local?.(msg);
  }
  function redimensionar() {
    const nova = medir();
    if (nova.largura === medidas.largura && nova.altura === medidas.altura && nova.dpr === medidas.dpr) return;
    medidas = nova;
    enviar({ tipo: 'redimensionar', medidas: nova });
  }
  function observarDpr() {
    window.matchMedia?.(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => {
      redimensionar();
      observarDpr();
    }, { once: true, signal });
  }
  function visibilidade() {
    enviar({ tipo: 'pausar', pausada: pausada || document.hidden });
  }
  function finalizarMontagem() {
    clearTimeout(prazo);
    remocao.disconnect();
    if (montagens.get(host) === destruir) montagens.delete(host);
  }
  function destruir(erro: unknown = new DOMException('Montagem cancelada', 'AbortError')) {
    if (signal.aborted) return;
    vida.abort();
    finalizarMontagem();
    tamanho.disconnect();
    canvas?.remove();
    if (worker) encerrar(worker);
    local?.({ tipo: 'destruir' });
    worker = undefined;
    local = undefined;
    if (!ultimas) rejeitar(erro);
  }
  const cena: Cena = {
    definir: parcial => enviar({ tipo: 'definir', parcial }),
    pausar(valor) {
      if (pausada === valor) return;
      pausada = valor;
      visibilidade();
    },
    estatisticas: () => ({ ...ultimas! }),
    destruir,
  };
  function evento(e: EventoCena) {
    if (e.tipo === 'perdida') destruir(new Error('Contexto WebGL perdido'));
    if (e.tipo === 'foco') canvas.style.cursor = e.divisao ? 'pointer' : '';
    aoEvento(e);
  }
  function receber(msg: Saida) {
    if (signal.aborted) return;
    if (msg.tipo === 'falha') return falha(new Error(msg.motivo));
    if (msg.tipo === 'evento') return evento(msg.evento);
    if (msg.tipo !== 'quadro') return;
    const primeiro = !ultimas;
    ultimas = msg.estatisticas;
    if (!primeiro) return;
    finalizarMontagem();
    host.appendChild(canvas);
    if (op.divisao === 'group') observarPonteiro(canvas, enviar, signal);
    if (document.hidden || pausada) visibilidade();
    resolver(cena);
  }
  function novoCanvas() {
    const el = document.createElement('canvas');
    el.style.cssText = 'display:block;width:100%;height:100%;object-fit:contain';
    el.setAttribute('aria-hidden', 'true');
    return el;
  }
  function naPagina() {
    canvas = novoCanvas();
    local = executor(receber, lado => {
      const textura = document.createElement('canvas');
      textura.width = textura.height = lado;
      return textura;
    });
    local({ tipo: 'criar', opcoes, canvas, medidas: { ...medidas } });
  }
  function falha(erro: unknown) {
    if (signal.aborted) return;
    if (ultimas) return evento({ tipo: 'perdida' });
    if (!worker) return destruir(erro);
    clearTimeout(prazo);
    const antigo = worker;
    worker = undefined;
    encerrar(antigo);
    naPagina();
  }

  montagens.set(host, destruir);
  if (host.isConnected) remocao.observe(host.ownerDocument, { childList: true, subtree: true });
  tamanho.observe(host);
  window.addEventListener('resize', redimensionar, { signal });
  document.addEventListener('visibilitychange', visibilidade, { signal });
  observarDpr();
  if (typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
    && typeof HTMLCanvasElement.prototype.transferControlToOffscreen === 'function') {
    try {
      const w = new Worker(new URL('./operario.ts', import.meta.url), { type: 'module' });
      worker = w;
      w.onmessage = ({ data }: MessageEvent<Saida>) => receber(data);
      w.onerror = e => {
        e.preventDefault();
        falha(e.error ?? new Error(e.message));
      };
      w.onmessageerror = falha;
      canvas = novoCanvas();
      const fora = canvas.transferControlToOffscreen();
      prazo = setTimeout(() => falha(new Error('Worker sem resposta')), 30000);
      w.postMessage({ tipo: 'criar', opcoes, canvas: fora, medidas } satisfies Entrada, [fora]);
    } catch (erro) {
      if (worker) falha(erro);
      else naPagina();
    }
  } else naPagina();

  // O contrato segue Promise<Cena>. Uma desmontagem pode cancelar a operação
  // ainda pendente, antes de o primeiro quadro disponibilizar a Cena.
  return Object.assign(pronta, { destruir });
};
