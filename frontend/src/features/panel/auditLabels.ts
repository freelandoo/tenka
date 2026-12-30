/** Nomes da auditoria em português: tela de Auditoria e histórico da ficha do cliente. */
export const AREA_OPTIONS = [
  ['loja', 'Loja'], ['financeiro', 'Financeiro'], ['atendimento', 'Atendimento'],
  ['whatsapp', 'WhatsApp'], ['projetos', 'Projetos'], ['diarias', 'Diárias'],
  ['clientes', 'Clientes'], ['configuracoes', 'Configurações'],
] as const;

export const areaName = (area: string) => AREA_OPTIONS.find(([value]) => value === area)?.[1] ?? area;
export const actionName = (action: string) => {
  const names: Record<string, string> = {
    insert: 'Criado', update: 'Atualizado', delete: 'Excluído', generated: 'Ocorrência gerada',
    reminder_attempt: 'Tentativa de lembrete', reminder_result: 'Resultado do lembrete',
    daily_reminder_attempt: 'Tentativa de aviso da diária',
    daily_reminder_result: 'Resultado do aviso da diária',
    message_recorded: 'Mensagem registrada',
    pendencia_insert: 'Pendência criada', pendencia_update: 'Pendência atualizada',
    link_cobranca_insert: 'Link de cobrança criado', link_cobranca_update: 'Link de cobrança atualizado',
    link_assinatura_insert: 'Link de assinatura criado', link_assinatura_update: 'Link de assinatura atualizado',
    link_assinatura_delete: 'Link de assinatura excluído',
    link_cliente_insert: 'Link da loja criado', link_cliente_update: 'Link da loja atualizado',
    link_cliente_delete: 'Link da loja excluído',
    cliente_insert: 'Cliente criado', cliente_update: 'Cliente atualizado', cliente_delete: 'Cliente excluído',
    custo_insert: 'Custo criado', custo_update: 'Custo atualizado', custo_delete: 'Custo excluído',
    usuario_insert: 'Usuário criado', usuario_update: 'Usuário atualizado', usuario_delete: 'Usuário excluído',
    lembrete_insert: 'Lembrete criado', lembrete_update: 'Lembrete atualizado', lembrete_delete: 'Lembrete excluído',
    mensalidade_insert: 'Mensalidade criada', mensalidade_update: 'Mensalidade atualizada',
    lote_insert: 'Lote de cobrança criado', lote_update: 'Lote de cobrança atualizado',
    generation_run: 'Geração de diárias', monthly_generation_run: 'Geração de mensalidades',
    provider_operation: 'Operação financeira',
    personal_report_attempt: 'Tentativa de resumo pessoal', personal_report_result: 'Resultado do resumo pessoal',
    series_insert: 'Repetição criada', series_update: 'Repetição atualizada', series_delete: 'Repetição excluída',
  };
  if (names[action]) return names[action];
  const label = action.replace(/[._-]+/g, ' ').trim();
  return label.charAt(0).toLocaleUpperCase('pt-BR') + label.slice(1);
};
