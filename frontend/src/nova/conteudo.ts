import type { Divisao, DivisaoFilha, Ramo } from './contrato';

export interface Abertura {
  nome: string;
  /** Partes do H1; `cor: true` pinta com a tinta da divisão. */
  titulo: { texto: string; cor?: boolean }[];
  apoio: string;
  acao: string;
}

export const ROTAS: Record<Divisao, string> = {
  group: '/novo',
  tech: '/novo/tech',
  studios: '/novo/studios',
  games: '/novo/games',
};

export const ABERTURAS: Record<Divisao, Abertura> = {
  group: {
    nome: 'Tenka Group',
    titulo: [{ texto: 'O que você quer colocar em movimento?' }],
    apoio: 'Tecnologia, criação visual e experiências interativas.',
    acao: 'Conversar',
  },
  tech: {
    nome: 'Tenka Tech',
    titulo: [{ texto: 'Ganhe tempo.' }, { texto: 'Abra espaço para vender.', cor: true }],
    apoio: 'Sites para atrair clientes no Google, atendimento com IA e sistemas sob medida.',
    acao: 'Conversar sobre meu negócio',
  },
  studios: {
    nome: 'Tenka Studios',
    titulo: [{ texto: 'Dê forma ao que você' }, { texto: 'vende.', cor: true }],
    apoio: 'Maquetes 3D, animações e identidade visual para apresentar seu projeto antes da produção.',
    acao: 'Conversar sobre meu projeto',
  },
  games: {
    nome: 'Tenka Games',
    titulo: [{ texto: 'Aprenda jogando.' }, { texto: 'Treine fazendo.', cor: true }],
    apoio: 'Jogos, ativações de marca e treinamentos em realidade virtual.',
    acao: 'Conversar sobre meu projeto',
  },
};

export const DIVISOES: { id: DivisaoFilha; nome: string; linha: string }[] = [
  { id: 'tech', nome: 'Tenka Tech', linha: 'Atraia e atenda melhor' },
  { id: 'studios', nome: 'Tenka Studios', linha: 'Dê forma ao que você vende' },
  { id: 'games', nome: 'Tenka Games', linha: 'Crie mundos que se jogam' },
];

export const RAMOS: { id: Ramo; nome: string }[] = [
  { id: 'oficina', nome: 'Oficina' },
  { id: 'clinica', nome: 'Clínica' },
  { id: 'loja', nome: 'Loja' },
];

export const ETAPAS = ['Esboço', 'Forma', 'Acabamento'];
