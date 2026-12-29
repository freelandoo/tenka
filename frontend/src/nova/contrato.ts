/**
 * Contrato entre o layout (React, `nova/`) e o 3D (three puro, `nova/cena/`).
 *
 * O layout nunca importa `three`; a cena nunca lê React, rota ou CSS. Mudou
 * aqui, muda dos dois lados. Ver docs/nova-experiencia/ARQUITETURA.md.
 */
export type Divisao = 'group' | 'tech' | 'studios' | 'games';
export type DivisaoFilha = Exclude<Divisao, 'group'>;
/** Objetos avulsos, usados nas seções abaixo da abertura e nas páginas internas. */
export type Objeto = 'catraca' | 'maquete' | 'oculos' | 'fliperama' | 'simbolo';
export type Cenario = Divisao | Objeto;
export type Nivel = 'alto' | 'medio' | 'baixo';
export type Ramo = 'oficina' | 'clinica' | 'loja';

export interface Controles {
  /** Tudo que é sorteado nasce daqui: mesma semente, mesmo resultado. */
  semente: number;
  /** group: módulo em destaque. */
  foco: DivisaoFilha | null;
  /** tech: 0..1, posição X do corte na largura do canvas (esquerda = antes). */
  divisor: number;
  /** tech: que negócio aparece na bancada. */
  ramo: Ramo;
  /** studios: 0 esboço, 1 forma, 2 acabamento; a cena anima até o valor. */
  etapa: number;
  /** games: false = câmera de vitrine; true = o visitante dirige. */
  jogando: boolean;
  /** games: direção contínua, cada eixo em -1..1 (x direita, y para a frente). */
  comando: { x: number; y: number };
  /** objetos: 0..1, a transformação do objeto (fechado→aberto, terreno→prédio); a cena anima até o valor. */
  acao: number;
  /** objetos: giro em voltas a partir da pose de vitrine (-0.5..0.5); a cena anima até o valor. */
  giro: number;
}

export type EventoCena =
  | { tipo: 'foco'; divisao: DivisaoFilha | null }
  | { tipo: 'escolha'; divisao: DivisaoFilha }
  | { tipo: 'placar'; entregues: number; total: number }
  /** Contexto WebGL perdido: o layout volta para a imagem estática. */
  | { tipo: 'perdida' };

export interface OpcoesCena {
  divisao: Cenario;
  nivel: Nivel;
  reduzirMovimento: boolean;
  controles: Controles;
  aoEvento: (evento: EventoCena) => void;
}

export interface Estatisticas {
  chamadas: number;
  triangulos: number;
  /** Quadros desenhados desde o início; parado = não cresce. */
  quadros: number;
  dpr: number;
  geometrias: number;
  texturas: number;
}

export interface Cena {
  definir(parcial: Partial<Controles>): void;
  /** Fora da tela ou aba escondida: nenhum quadro é desenhado. */
  pausar(pausada: boolean): void;
  estatisticas(): Estatisticas;
  destruir(): void;
}

/** Resolve só depois do primeiro quadro desenhado, para trocar a imagem sem piscar. */
export type CriarCena = (host: HTMLElement, opcoes: OpcoesCena) => Promise<Cena>;

export const CONTROLES_INICIAIS: Controles = {
  semente: 7,
  foco: null,
  divisor: 0.5,
  ramo: 'oficina',
  etapa: 2,
  jogando: false,
  comando: { x: 0, y: 0 },
  acao: 0,
  giro: 0,
};

/** Cor oficial de cada divisão (tabloid/divisions.ts) e a versão legível como texto. */
export const CORES: Record<Divisao, { cor: string; tinta: string; fundo: string }> = {
  group: { cor: '#1b1613', tinta: '#1b1613', fundo: '#f6ebde' },
  tech: { cor: '#00d9e0', tinta: '#00717a', fundo: '#f1eee6' },
  studios: { cor: '#e0262f', tinta: '#bf1a24', fundo: '#f6ebde' },
  games: { cor: '#ff6a0a', tinta: '#ff6a0a', fundo: '#15100d' },
};
