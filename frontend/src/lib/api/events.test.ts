import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { subscribeRealtime } from './events';
import { loadTokens, saveTokens } from './client';
let cleanup: (() => void) | undefined;
const sources: FakeEventSource[] = [];
class FakeEventSource {
  onmessage: unknown;
  onerror: (() => void) | null = null;
  close = vi.fn();
  constructor(_url: string) { sources.push(this); }
}
beforeEach(() => {
  vi.useFakeTimers(); sources.length = 0;
  localStorage.clear(); sessionStorage.clear();
  saveTokens({ accessToken: 'fictional-sse-access', refreshToken: 'fictional-sse-refresh' });
  vi.stubGlobal('EventSource', FakeEventSource);
});
afterEach(() => { cleanup?.(); cleanup = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });
it('does not reopen SSE or retry a refresh whose rotation result is unknown', async () => {
  const fetcher = vi.fn().mockRejectedValue(new DOMException('Timeout', 'TimeoutError'));
  vi.stubGlobal('fetch', fetcher);
  cleanup = subscribeRealtime(['projects'], vi.fn());
  expect(sources).toHaveLength(1);
  sources[0].onerror!();
  await vi.advanceTimersByTimeAsync(30_000);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(sources).toHaveLength(1);
  expect(loadTokens()).not.toBeNull();
});
it('reopens SSE once after successful token renewal', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ accessToken: 'fictional-new-sse', refreshToken: 'fictional-new-refresh' }), { status: 200 })));
  cleanup = subscribeRealtime(['projects'], vi.fn());
  sources[0].onerror!();
  await vi.advanceTimersByTimeAsync(3000);
  expect(sources).toHaveLength(2);
});
