import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { activateConnectivity, getConnectionState } from './connectivity';
import { ApiError } from './client';
import { reportTransport } from './transport';
const cleanups: Array<() => void> = [];
const fail = (metadata = {}) => reportTransport({ type: 'failure', error: new ApiError(503, 'service-unavailable', undefined, metadata) });
const ready = () => new Response(JSON.stringify({ status: 'ready', db: true }), { status: 200 });
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  await Promise.resolve();
  vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals();
});
it('never probes outside active panel and deduplicates two consumers', async () => {
  const fetcher = vi.fn().mockResolvedValue(ready()); vi.stubGlobal('fetch', fetcher);
  fail(); await vi.advanceTimersByTimeAsync(60_000); expect(fetcher).not.toHaveBeenCalled();
  cleanups.push(activateConnectivity(), activateConnectivity());
  fail(); fail();
  await vi.advanceTimersByTimeAsync(5000);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(getConnectionState().phase).toBe('recovered'); // old API without state works
  await vi.advanceTimersByTimeAsync(60_000); expect(fetcher).toHaveBeenCalledTimes(1);
});
it('respects Retry-After and does not treat resource success as recovery', async () => {
  const fetcher = vi.fn().mockResolvedValue(ready()); vi.stubGlobal('fetch', fetcher);
  cleanups.push(activateConnectivity()); fail({ retryAfterSeconds: 20 });
  reportTransport({ type: 'success' });
  expect(getConnectionState().phase).toBe('unavailable');
  await vi.advanceTimersByTimeAsync(19_999); expect(fetcher).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1); expect(fetcher).toHaveBeenCalledTimes(1);
});
it('pauses hidden/offline, does not equate online with healthy, and cleans up', async () => {
  const fetcher = vi.fn().mockResolvedValue(ready()); vi.stubGlobal('fetch', fetcher);
  const stop = activateConnectivity(); cleanups.push(stop);
  fail();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(60_000); expect(fetcher).not.toHaveBeenCalled();
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false); window.dispatchEvent(new Event('offline'));
  expect(getConnectionState().phase).toBe('offline');
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true); window.dispatchEvent(new Event('online'));
  expect(getConnectionState().phase).toBe('unavailable');
  stop(); await vi.advanceTimersByTimeAsync(60_000);
  expect(fetcher).not.toHaveBeenCalled(); expect(getConnectionState().phase).toBe('healthy');
});
it('ignores business permissions and provider timeouts as global availability signals', () => {
  cleanups.push(activateConnectivity());
  for (const error of [new ApiError(400, 'invalid-body'), new ApiError(403, 'forbidden'), new ApiError(504, 'dependency-timeout'), new ApiError(503, 'asaas-nao-configurado'), new ApiError(502, 'asaas-recusou')]) reportTransport({ type: 'failure', error });
  expect(getConnectionState().phase).toBe('healthy');
});
it('uses bounded backoff and aborts the only in-flight readiness request on unmount', async () => {
  const signals: AbortSignal[] = [];
  const fetcher = vi.fn().mockImplementation((_url, init: RequestInit) => { signals.push(init.signal!); return new Promise((_resolve, reject) => init.signal!.addEventListener('abort', () => reject(init.signal!.reason))); });
  vi.stubGlobal('fetch', fetcher);
  const stop = activateConnectivity(); cleanups.push(stop); fail();
  await vi.advanceTimersByTimeAsync(5000); expect(getConnectionState().phase).toBe('reconnecting');
  await vi.advanceTimersByTimeAsync(3000); expect(signals[0].aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(9999); expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1); expect(fetcher).toHaveBeenCalledTimes(2);
  stop(); expect(signals[1].aborted).toBe(true);
  await vi.advanceTimersByTimeAsync(120_000); expect(fetcher).toHaveBeenCalledTimes(2);
});

it('never lets exponential probe backoff exceed 30 seconds', async () => {
  const attempts: number[] = [];
  const fetcher = vi.fn().mockImplementation(() => { attempts.push(Date.now()); return Promise.resolve(new Response('{}', { status: 503 })); });
  vi.stubGlobal('fetch', fetcher);
  cleanups.push(activateConnectivity()); fail();
  await vi.advanceTimersByTimeAsync(95_000);
  expect(attempts.slice(1).map((time, index) => time - attempts[index])).toEqual([10_000, 20_000, 30_000, 30_000]);
});
