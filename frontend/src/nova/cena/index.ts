import type { CriarCena } from '../contrato';

const carregar = {
  group: () => import('./group'),
  tech: () => import('./tech'),
  studios: () => import('./studios'),
  games: () => import('./games'),
};

export const criarCena: CriarCena = async (host, opcoes) => {
  const [{ iniciar }, { montar }] = await Promise.all([import('./motor'), carregar[opcoes.divisao]()]);
  return iniciar(host, opcoes, montar);
};
