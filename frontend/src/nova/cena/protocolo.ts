import type { Controles, Estatisticas, EventoCena, OpcoesCena } from '../contrato';

export interface Medidas { largura: number; altura: number; dpr: number }
export type Posicao = { x: number; y: number };
export interface Ponteiro { posicao: Posicao | null; clique?: Posicao }
export type Superficie = HTMLCanvasElement | OffscreenCanvas;
export type CriarTextura = (lado: number) => Superficie;

export type Entrada =
  | { tipo: 'criar'; canvas: Superficie; opcoes: Omit<OpcoesCena, 'aoEvento'>; medidas: Medidas }
  | { tipo: 'definir'; parcial: Partial<Controles> }
  | { tipo: 'pausar'; pausada: boolean }
  | { tipo: 'redimensionar'; medidas: Medidas }
  | { tipo: 'ponteiro'; dados: Ponteiro }
  | { tipo: 'destruir' };

export type Saida =
  | { tipo: 'quadro'; estatisticas: Estatisticas }
  | { tipo: 'evento'; evento: EventoCena }
  | { tipo: 'falha'; motivo: string }
  | { tipo: 'destruida' };
