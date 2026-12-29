import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { apiRequest, loadTokens, saveTokens } from './client';
beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const hanging = (_url: unknown, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
});
it('ends a hanging fetch after the deadline and never replays mutation', async () => {
  const fetcher = vi.fn(hanging); vi.stubGlobal('fetch', fetcher);
  const pending = apiRequest('/projects', { method: 'POST', body: {} });
  const assertion = expect(pending).rejects.toMatchObject({ code: 'timeout' });
  await vi.advanceTimersByTimeAsync(15_000); await assertion;
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('aborts explicitly without losing tokens', async () => {
  saveTokens({ accessToken: 'fictional', refreshToken: 'fictional-refresh' });
  vi.stubGlobal('fetch', vi.fn(hanging));
  const controller = new AbortController();
  const pending = apiRequest('/projects', { signal: controller.signal });
  const assertion = expect(pending).rejects.toMatchObject({ code: 'cancelled' });
  controller.abort(); await assertion;
  expect(loadTokens()).not.toBeNull();
});
it('keeps the deadline through a hanging response body', async () => {
  vi.stubGlobal('fetch', vi.fn().mockImplementation((_url, init) => Promise.resolve({ ok: true, status: 200, headers: new Headers(), text: () => new Promise((_r, reject) => init.signal.addEventListener('abort', () => reject(init.signal.reason))) })));
  const pending = apiRequest('/projects'); const assertion = expect(pending).rejects.toMatchObject({ code: 'timeout' });
  await vi.advanceTimersByTimeAsync(15_000); await assertion;
});
it('turns gateway HTML into safe text and reads optional metadata', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>private stack</html>', { status: 502, headers: { 'Retry-After': '9', 'X-Request-Id': 'request-fictional' } })));
  await expect(apiRequest('/projects')).rejects.toMatchObject({ status: 502, message: 'Serviço temporariamente indisponível. Tente novamente em instantes.', requestId: 'request-fictional', retryAfterSeconds: 9 });
});
it('keeps an explicitly long request alive beyond 15 seconds', async () => {
  vi.stubGlobal('fetch', vi.fn(hanging));
  const pending = apiRequest('/slow', { timeoutMs: 60_000 });
  let settled = false; void pending.catch(() => { settled = true; });
  await vi.advanceTimersByTimeAsync(15_001); expect(settled).toBe(false);
  const assertion = expect(pending).rejects.toMatchObject({ code: 'timeout' });
  await vi.advanceTimersByTimeAsync(44_999); await assertion;
});

it('keeps audited provider calls beyond 15 seconds and preserves unbounded reconciliation compatibility', async () => {
  const controller = new AbortController();
  vi.stubGlobal('fetch', vi.fn(hanging));
  const provider = apiRequest('/projects/fictional/subscription/tenka-link', { method: 'POST', signal: controller.signal });
  const reconciliation = apiRequest('/admin/finance/reconciliation', { method: 'POST', signal: controller.signal });
  let finished = 0;
  void provider.catch(() => { finished++; }); void reconciliation.catch(() => { finished++; });
  await vi.advanceTimersByTimeAsync(15_001); expect(finished).toBe(0);
  const assertions = [expect(provider).rejects.toMatchObject({ code: 'cancelled' }), expect(reconciliation).rejects.toMatchObject({ code: 'cancelled' })];
  controller.abort(); await Promise.all(assertions);
});
it('times out refresh without invalidation or replay', async () => {
  saveTokens({ accessToken: 'fictional', refreshToken: 'fictional-refresh' });
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })).mockImplementation(hanging);
  vi.stubGlobal('fetch', fetcher);
  const pending = apiRequest('/auth/me', { timeoutMs: 30_000 });
  const assertion = expect(pending).rejects.toMatchObject({ code: 'timeout' });
  await vi.advanceTimersByTimeAsync(15_000); await assertion;
  expect(fetcher).toHaveBeenCalledTimes(2); expect(loadTokens()).not.toBeNull();
});
it('ignores cancellation while waiting for shared refresh and never replays cancelled caller', async () => {
  saveTokens({ accessToken: 'fictional', refreshToken: 'fictional-refresh' });
  let release!: (response: Response) => void;
  const fetcher = vi.fn().mockResolvedValueOnce(new Response('{}', { status: 401 })).mockImplementation(() => new Promise<Response>(resolve => { release = resolve; }));
  vi.stubGlobal('fetch', fetcher); const controller = new AbortController();
  const pending = apiRequest('/auth/me', { signal: controller.signal });
  await vi.advanceTimersByTimeAsync(1);
  const assertion = expect(pending).rejects.toMatchObject({ code: 'cancelled' }); controller.abort(); await assertion;
  release(new Response(JSON.stringify({ accessToken: 'fictional-rotated', refreshToken: 'fictional-rotated-refresh' }), { status: 200 }));
  await vi.advanceTimersByTimeAsync(1);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(loadTokens()?.accessToken).toBe('fictional-rotated');
});

it('reads additive JSON metadata without requiring it on legacy errors', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ error: 'service-unavailable', message: '<html>never show this</html>', requestId: 'fictional-json', retryable: true, retryAfterSeconds: 5 }), { status: 503 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  await expect(apiRequest('/projects')).rejects.toMatchObject({ code: 'service-unavailable', requestId: 'fictional-json', retryable: true, retryAfterSeconds: 5 });
  await expect(apiRequest('/projects')).rejects.toMatchObject({ code: 'forbidden', status: 403 });
});
it('rejects malformed successful JSON without leaking raw body', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>private detail</html>')));
  await expect(apiRequest('/projects')).rejects.toMatchObject({ code: 'invalid-response', message: 'Serviço temporariamente indisponível. Tente novamente em instantes.' });
});
it('does not send a caller already cancelled', async () => {
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const controller = new AbortController(); controller.abort();
  await expect(apiRequest('/projects', { signal: controller.signal })).rejects.toMatchObject({ code: 'cancelled' });
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(['header', 'body'])('accepts safe requestId with colon from %s and rejects unsafe identifiers', async (source) => {
  for (const id of ['gate2:timeout_1.-', 'unsafe/<script>', 'x'.repeat(129), 'with space']) {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'dependency-timeout', retryable: true, ...(source === 'body' ? { requestId: id } : {}) }), { status: 504, headers: source === 'header' ? { 'X-Request-Id': id } : {} })));
    await expect(apiRequest('/projects')).rejects.toMatchObject({ requestId: id === 'gate2:timeout_1.-' ? id : undefined });
  }
});
it.each(['cancel', 'timeout'])('aborts a pending mutation body on %s and never replays it', async (reason) => {
  const controller = new AbortController(); let signal!: AbortSignal;
  const fetcher = vi.fn().mockImplementation((_url, init) => {
    signal = init.signal;
    return Promise.resolve({ ok: true, status: 200, headers: new Headers(), text: () => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })) });
  });
  vi.stubGlobal('fetch', fetcher);
  const pending = apiRequest('/projects', { method: 'POST', body: {}, signal: controller.signal });
  const assertion = expect(pending).rejects.toMatchObject({ code: reason === 'cancel' ? 'cancelled' : 'timeout' });
  await vi.advanceTimersByTimeAsync(1);
  if (reason === 'cancel') controller.abort(); else await vi.advanceTimersByTimeAsync(14_999);
  await assertion; expect(signal.aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(120_000); expect(fetcher).toHaveBeenCalledTimes(1);
});
