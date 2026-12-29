import { executor } from './executor';
import type { Entrada } from './protocolo';

const receber = executor(saida => globalThis.postMessage(saida), lado => new OffscreenCanvas(lado, lado));
globalThis.onmessage = ({ data }: MessageEvent<Entrada>) => {
  if (data.tipo === 'criar' && typeof requestAnimationFrame !== 'function') {
    globalThis.postMessage({ tipo: 'falha', motivo: 'Worker sem requestAnimationFrame' });
    return;
  }
  receber(data);
};
