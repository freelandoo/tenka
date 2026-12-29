import { ApiError, type ApiErrorMetadata } from './errors';
export type TransportEvent = { type: 'failure'; error: ApiError } | { type: 'success' };
const listeners = new Set<(event: TransportEvent) => void>();
export function subscribeTransport(listener: (event: TransportEvent) => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function reportTransport(event: TransportEvent) { for (const listener of listeners) listener(event); }
export function isAvailabilityFailure(error: ApiError): boolean {
  return error.code === 'network' || error.code === 'timeout' || error.code === 'service-unavailable' ||
    (error.status === 504 && error.code === 'dependency-timeout' && error.retryable === true) ||
    ([502, 503, 504].includes(error.status) && [
      `http-${error.status}`, 'invalid-response', 'invalid-refresh-response',
    ].includes(error.code));
}
export const UNAVAILABLE_MESSAGE = 'Serviço temporariamente indisponível. Tente novamente em instantes.';
export const UNCERTAIN_MESSAGE = 'Não foi possível confirmar a operação; confira o estado antes de tentar novamente.';
export function waitForSignal<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const aborted = () => { signal.removeEventListener('abort', aborted); reject(signal.reason); };
    if (signal.aborted) { reject(signal.reason); return; }
    signal.addEventListener('abort', aborted, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', aborted));
  });
}
/** Deadline covers headers AND body. Caller abort never aborts a shared refresh. */
export async function withDeadline<T>(run: (signal: AbortSignal) => Promise<T>, timeoutMs: number | null, caller?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const cancel = () => controller.abort(new ApiError(0, 'cancelled', 'Solicitação cancelada.'));
  if (caller?.aborted) cancel();
  else caller?.addEventListener('abort', cancel, { once: true });
  const timer = timeoutMs === null ? undefined : setTimeout(() => controller.abort(new ApiError(0, 'timeout', 'O servidor demorou para responder. Tente novamente em instantes.')), timeoutMs);
  try {
    if (controller.signal.aborted) throw controller.signal.reason;
    return await waitForSignal(run(controller.signal), controller.signal);
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener('abort', cancel);
  }
}
function safeText(value: unknown): string | undefined {
  return typeof value === 'string' && value.length <= 500 && value.trim() && !/[<>]|\bat\s+\S+\s*\(/.test(value) ? value : undefined;
}
export function retryAfterSeconds(value: string | null, now = Date.now()): number | undefined {
  if (!value) return undefined;
  const seconds = /^\d+$/.test(value.trim()) ? Number(value) : (Date.parse(value) - now) / 1000;
  return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds)) : undefined;
}
function metadata(res: Response, data: Record<string, unknown>): ApiErrorMetadata {
  const requestId = res.headers.get('X-Request-Id') ?? data.requestId;
  return {
    requestId: typeof requestId === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(requestId) ? requestId : undefined,
    retryAfterSeconds: retryAfterSeconds(res.headers.get('Retry-After')) ??
      (Number.isInteger(data.retryAfterSeconds) && Number(data.retryAfterSeconds) >= 1 && Number(data.retryAfterSeconds) <= 30 ? Number(data.retryAfterSeconds) : undefined),
    retryable: typeof data.retryable === 'boolean' ? data.retryable : undefined,
  };
}
export async function fetchJson(url: string, init: RequestInit, signal: AbortSignal): Promise<{ response: Response; data: unknown }> {
  try {
    const response = await fetch(url, { ...init, signal });
    const text = await response.text();
    if (signal.aborted) throw signal.reason;
    let data: unknown = null;
    try { data = text ? JSON.parse(text) : null; } catch {
      if (response.ok) throw new ApiError(502, 'invalid-response', UNAVAILABLE_MESSAGE);
    }
    if (!response.ok) {
      const fields = data && typeof data === 'object' ? data as Record<string, unknown> : {};
      const code = safeText(fields.error) ?? `http-${response.status}`;
      const message = code === 'operation-uncertain' ? UNCERTAIN_MESSAGE : response.status >= 500 ? UNAVAILABLE_MESSAGE : safeText(fields.message) ?? code;
      throw new ApiError(response.status, code, message, metadata(response, fields));
    }
    return { response, data };
  } catch (error) {
    if (signal.aborted) throw signal.reason;
    if (error instanceof ApiError) throw error;
    throw new ApiError(0, 'network', 'Sem conexão com o servidor.');
  }
}
