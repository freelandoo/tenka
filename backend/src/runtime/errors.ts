export function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

const transient = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN',
  'ENETUNREACH', 'EHOSTUNREACH', '08000', '08001', '08003', '08006',
  '53300', '57P01', '57P02', '57P03',
]);

function isSingleTransientConnectionError(error: unknown): boolean {
  const code = errorCode(error);
  if (code !== undefined) return transient.has(code);
  // pg 8.22 emits these fixed messages without a machine-readable code.
  return error instanceof Error && [
    'Connection terminated unexpectedly', 'Connection terminated',
    'Connection terminated due to connection timeout',
    'timeout exceeded when trying to connect',
  ].includes(error.message);
}

/** Node autoSelectFamily can fail several addresses in a single AggregateError.
 * Inspect only native aggregate members, bounded against cycles/large inputs.
 * A permanent/unknown member prevents retry of the entire acquisition.
 */
function aggregateMembers(error: AggregateError): unknown[] | undefined {
  const members: unknown[] = [];
  const seen = new Set<AggregateError>();
  let visited = 0;
  function visit(value: unknown, depth: number): boolean {
    if (++visited > 64 || depth > 4) return false;
    if (value instanceof AggregateError) {
      const code = errorCode(value);
      if (seen.has(value) || (code !== undefined && !transient.has(code))
        || !Array.isArray(value.errors) || !value.errors.length || value.errors.length > 16) return false;
      seen.add(value);
      return value.errors.every((member: unknown) => visit(member, depth + 1));
    }
    members.push(value);
    return members.length <= 16;
  }
  return visit(error, 0) ? members : undefined;
}

export function isTransientConnectionError(error: unknown): boolean {
  if (!(error instanceof AggregateError)) return isSingleTransientConnectionError(error);
  const members = aggregateMembers(error);
  return Boolean(members?.length && members.every(isSingleTransientConnectionError));
}

function classificationCode(error: unknown): string | undefined {
  if (!(error instanceof AggregateError)) return errorCode(error);
  const members = aggregateMembers(error);
  if (!members?.length || !members.every(isSingleTransientConnectionError)) return undefined;
  return members.some((member) => errorCode(member) === 'ETIMEDOUT') ? 'ETIMEDOUT' : errorCode(members[0]);
}

export function infrastructureFailure(error: unknown): {
  status: 503 | 504 | 500; error: 'service-unavailable' | 'dependency-timeout' | 'internal-error';
  message: string; retryable: boolean;
} {
  if (classificationCode(error) === 'ETIMEDOUT' || (!(error instanceof AggregateError)
    && error instanceof Error && errorCode(error) === undefined && error.message === 'Query read timeout')) {
    return { status: 504, error: 'dependency-timeout', message: 'Tempo de resposta excedido. Confira o estado da operação antes de tentar novamente.', retryable: true };
  }
  if (isTransientConnectionError(error)) return {
    status: 503, error: 'service-unavailable',
    message: 'Serviço temporariamente indisponível. Tente novamente em instantes.', retryable: true,
  };
  return { status: 500, error: 'internal-error', message: 'Não foi possível concluir a solicitação.', retryable: false };
}

/** Only known codes leave the runtime boundary, never an arbitrary error field. */
export function safeError(error: unknown): { code: string } {
  const code = classificationCode(error);
  return { code: code && (transient.has(code) || [
    '28P01', '28000', '3D000', '42601', '42P01', '42703', '57014',
    'ENOTFOUND', 'RUNTIME_CONFIG', 'STARTUP_TIMEOUT',
  ].includes(code)) ? code : 'UNKNOWN' };
}
