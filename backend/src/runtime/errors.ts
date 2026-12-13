export function errorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined;
  return typeof error.code === 'string' ? error.code : undefined;
}

const transient = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'EAI_AGAIN',
  'ENETUNREACH', 'EHOSTUNREACH', '08000', '08001', '08003', '08006',
  '53300', '57P01', '57P02', '57P03',
]);

export function isTransientConnectionError(error: unknown): boolean {
  const code = errorCode(error);
  if (code && transient.has(code)) return true;
  // pg 8.22 emits these fixed messages without a machine-readable code.
  return error instanceof Error && [
    'Connection terminated unexpectedly', 'Connection terminated',
    'Connection terminated due to connection timeout',
    'timeout exceeded when trying to connect',
  ].includes(error.message);
}

export function infrastructureFailure(error: unknown): {
  status: 503 | 504 | 500; error: 'service-unavailable' | 'dependency-timeout' | 'internal-error';
  message: string; retryable: boolean;
} {
  if (errorCode(error) === 'ETIMEDOUT' || (error instanceof Error && error.message === 'Query read timeout')) {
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
  const code = errorCode(error);
  return { code: code && (transient.has(code) || [
    '28P01', '28000', '3D000', '42601', '42P01', '42703', '57014',
    'ENOTFOUND', 'RUNTIME_CONFIG', 'STARTUP_TIMEOUT',
  ].includes(code)) ? code : 'UNKNOWN' };
}
