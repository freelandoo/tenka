import { randomUUID } from 'node:crypto';

// Explicit allowlist: even error.code may contain provider/user-supplied data.
const safeCodes = new Set([
  'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE', 'ENOTFOUND', 'EAI_AGAIN',
  'ENETUNREACH', 'EHOSTUNREACH',
  '08000', '08001', '08003', '08004', '08006', '08007', '08P01',
  '53300', '53400', '57P01', '57P02', '57P03', '57014',
]);

/** Background boundaries have no HTTP request; errorId correlates this occurrence. */
export function reportFailure(
  event: 'db.pool.idle_error' | 'finance.worker.tick_failed',
  error: unknown,
  source?: 'start' | 'timer' | 'kick',
): void {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
  // Never pass the error/client itself, its message, stack, SQL or connection URL.
  console.error({
    level: 'error', event, errorId: randomUUID(),
    code: typeof code === 'string' && safeCodes.has(code) ? code : 'UNKNOWN',
    ...(source ? { source } : {}),
  });
}
