import type { FastifyReply } from 'fastify';
import { errorCode } from '../runtime/errors';

// Exact messages from versioned RPCs/triggers and validation in callers.
// Do not expose arbitrary P0001 text: database exceptions may include SQL/data.
const validationMessages = new Set([
  'Somente administradores podem alterar função ou status de usuários.',
  'Somente administradores podem alterar função, status ou vínculo de usuários.',
  'O e-mail não pode ser alterado pelo painel.',
  'O último administrador ativo não pode ser desativado nem rebaixado.',
  'Notificações só podem ter seen_at/read_at alterados.',
  'Somente administradores podem criar projetos.', 'Valor inválido.', 'Status inválido.',
  'Projeto não encontrado ou arquivado.', 'Projeto não encontrado, arquivado ou finalizado.',
  'Sem permissão para mover este projeto.', 'Linha inválida.', 'Sessão inválida.',
  'Responsável inválido ou inativo.', 'Contas de cliente não podem ser responsáveis por projetos.',
  'Dia inválido.', 'Post-it não encontrado.',
  'Registros de auditoria não podem ser alterados ou removidos.',
  'cliente-inexistente', 'projeto-inexistente', 'cliente-nao-corresponde-ao-projeto',
  'Cliente inexistente ou arquivado.', 'Escolha uma pessoa com WhatsApp verificado.',
  'A data final da repetição precisa ser depois do primeiro dia.', 'Este post-it não se repete.',
  'Data inválida.', 'Dia de vencimento inválido.', 'Data de início obrigatória.',
  'Vencimento mensal inválido.', 'Data de entrega inválida.',
]);
const constraintMessages: Readonly<Record<string, string>> = {
  '23505': 'Registro já existente.',
  '23503': 'Registro relacionado inexistente ou ainda em uso.',
  '23502': 'Preencha os campos obrigatórios.',
  '23514': 'Dados inválidos.',
  '22P02': 'Valor inválido.',
};

/**
 * Keep known validation responses; throw everything else to the B2 boundary.
 * Callers remain unchanged and the shared handler owns sanitization/status.
 */
export function sendDbError(err: unknown, reply: FastifyReply): FastifyReply {
  const code = errorCode(err);
  if (err instanceof Error && !(err instanceof AggregateError)
    && (code === undefined || code === 'P0001') && validationMessages.has(err.message)) {
    return reply.code(400).send({ error: err.message });
  }
  if (code === '23514' && err instanceof Error
    && err.message === 'observação é registro imutável: não pode ser editada') {
    return reply.code(400).send({ error: err.message });
  }
  const constraintMessage = code && Object.hasOwn(constraintMessages, code) ? constraintMessages[code] : undefined;
  if (constraintMessage) return reply.code(400).send({ error: constraintMessage });
  // Never pass an untrusted non-Error object/statusCode through reply.send.
  // SQL/connection Errors carry no HTTP status and reach the central handler.
  if (err instanceof Error) throw err;
  throw Object.assign(new Error('Database operation failed'), { code });
}
