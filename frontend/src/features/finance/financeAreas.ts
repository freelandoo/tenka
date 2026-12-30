type View = 'history' | 'payments' | 'links' | 'pending' | 'credits' | 'costs' | 'indicators';

/**
 * As áreas seguem o trabalho: o que se moveu, o que falta receber, o que o
 * sistema não resolveu, o que saiu e como fechou. `?aba=` guarda a visão, então
 * os endereços antigos caem na área certa.
 */
export const financeAreas: Array<{ label: string; hint: string; views: Array<[View, string]> }> = [
  { label: 'Movimentações', hint: 'O que entrou e o que falta entrar no mês.', views: [['history', 'Movimentações']] },
  { label: 'A receber', hint: 'O que foi combinado com cada cliente e os links para cobrar.', views: [['payments', 'Contratos'], ['links', 'Links de cobrança']] },
  { label: 'A conferir', hint: 'Pagamentos que o sistema não conseguiu ligar sozinho e valores guardados.', views: [['pending', 'Pendências'], ['credits', 'Créditos']] },
  { label: 'Custos', hint: 'O que a Tenka gastou no mês, com cada cliente e no geral.', views: [['costs', 'Custos']] },
  { label: 'Resultado', hint: 'Como o mês fechou, por projeto e por cliente.', views: [['indicators', 'Resultado']] },
];
