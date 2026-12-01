/** Textos dos códigos de recusa da conciliação (backend: finance/externalPayments). */
export const RECONCILE_ERRORS: Record<string, string> = {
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
  'valor-maior-que-a-etapa': 'O valor pago não pode passar do valor da etapa.',
};

export const reconcileMessage = (error: unknown, fallback: string) =>
  RECONCILE_ERRORS[error instanceof Error ? error.message : ''] ?? fallback;
