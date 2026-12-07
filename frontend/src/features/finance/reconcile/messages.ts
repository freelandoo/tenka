/** Textos dos códigos de recusa da conciliação (backend: finance/externalPayments). */
export const RECONCILE_ERRORS: Record<string, string> = {
  'excedente-exige-decisao': 'O pagamento excede o valor do projeto. Volte ao resumo e escolha o destino da diferença.',
  'valor-nao-fecha': 'A soma das linhas precisa ser igual ao valor recebido.',
  'cobranca-emitida': 'Uma das cobranças já foi emitida no Asaas ou no Mercado Pago. Dê baixa nela pela própria cobrança e concilie como "já registrado".',
  'competencia-ocupada': 'Essa competência já tem mensalidade registrada.',
  'cobranca-ja-comprovada': 'Uma das baixas já foi conciliada com outro pagamento.',
  'projeto-obrigatorio': 'Escolha o projeto de cada linha nova.',
  'servico-invalido': 'Dê um nome ao serviço recorrente.',
  'mensalidade-gerenciada-no-provedor': 'Esta mensalidade é cobrada automaticamente no provedor; altere o valor pela gestão da mensalidade.',
  'projeto-ja-tem-pagamentos': 'Este projeto já tem etapas; concilie marcando a etapa paga.',
  'projeto-sem-cliente': 'O projeto precisa ter um cliente.',
  'ja-conciliado': 'Este pagamento já foi conciliado.',
  'cobranca-em-link-do-cliente': 'Esta cobrança está num link de cobrança aberto. Revogue o link antes de conciliar por aqui.',
  'link-ja-pago': 'O cliente já pagou (ou está pagando) pelo link de cobrança. Confira antes: conciliar aqui seria pagamento em dobro.',
  'link-tente-novamente': 'O Pix do link ainda está sendo gerado ou o provedor não respondeu. Tente de novo em instantes.',
  'link-parcelado': 'Esta cobrança está num link com Pix parcelado; dê baixa pela parcela do link.',
  'link-em-revisao': 'O checkout do cartão deste link está em revisão. Resolva o link antes de conciliar.',
  'valor-maior-que-a-etapa': 'O valor pago não pode passar do valor da etapa.',
  'data-do-pagamento-anterior': 'Informe a data em que a diferença foi paga.',
  'saldo-ja-movimentado': 'O saldo criado nesta conciliação já foi cobrado ou conciliado com outro pagamento. Desfaça primeiro esse outro pagamento.',
  'etapa-ja-movimentada': 'Uma etapa desta conciliação mudou depois (foi emitida ou cobrada). Ajuste-a antes de desfazer.',
  'mensalidade-ja-movimentada': 'Uma mensalidade desta conciliação já foi cobrada no provedor.',
  'nao-conciliado': 'Este pagamento não está conciliado (foi arquivado ou ainda está pendente).',
};

export const reconcileMessage = (error: unknown, fallback: string) =>
  RECONCILE_ERRORS[error instanceof Error ? error.message : ''] ?? fallback;
