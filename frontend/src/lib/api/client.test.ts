import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest, loadTokens, saveTokens, refreshAccessToken, onUnauthorized } from './client';
const tokens = { accessToken: 'fictional-access', refreshToken: 'fictional-refresh' };
const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status });
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); saveTokens(tokens); });
afterEach(() => vi.unstubAllGlobals());
describe('session resilience', () => {
  it.each([503, 429, 502, 504])('preserves tokens after refresh HTTP %s', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(status, { error: 'unavailable' })));
    await refreshAccessToken();
    expect(loadTokens()).toEqual(tokens);
  });
  it.each(['network', '503'])('does not turn access 401 + refresh %s into logout', async (failure) => {
    const fetcher = vi.fn().mockResolvedValueOnce(json(401, { error: 'unauthorized' }));
    if (failure === 'network') fetcher.mockRejectedValueOnce(new TypeError('offline'));
    else fetcher.mockResolvedValueOnce(json(503, { error: 'service-unavailable' }));
    vi.stubGlobal('fetch', fetcher);
    const listener = vi.fn(); const off = onUnauthorized(listener);
    try {
      await expect(apiRequest('/auth/me')).rejects.toMatchObject({ status: failure === 'network' ? 0 : 503 });
      expect(loadTokens()).toEqual(tokens);
      expect(listener).not.toHaveBeenCalled();
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally { off(); }
  });
  it.each([[401, 'invalid-refresh'], [403, 'user-disabled'], [401, 'not-found']])('invalidates confirmed %s %s', async (status, code) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(json(401, {})).mockResolvedValueOnce(json(status as number, { error: code })));
    const listener = vi.fn(); const off = onUnauthorized(listener);
    try {
      await expect(apiRequest('/auth/me')).rejects.toBeDefined();
      expect(loadTokens()).toBeNull(); expect(listener).toHaveBeenCalledTimes(1);
    } finally { off(); }
  });
  it('resource 403 does not log out', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(403, { error: 'forbidden' })));
    await expect(apiRequest('/admin')).rejects.toMatchObject({ status: 403 });
    expect(loadTokens()).toEqual(tokens);
  });
  it('shares refresh and saves rotated tokens before replay', async () => {
    const rotated = { accessToken: 'fictional-rotated-access', refreshToken: 'fictional-rotated-refresh' };
    let release!: (res: Response) => void;
    const fetcher = vi.fn().mockImplementation((url: string, options: RequestInit) => {
      if (url.endsWith('/auth/refresh')) return new Promise<Response>(resolve => { release = resolve; });
      return Promise.resolve(json((options.headers as Record<string, string>).Authorization === `Bearer ${rotated.accessToken}` ? 200 : 401, {}));
    });
    vi.stubGlobal('fetch', fetcher);
    const requests = [apiRequest('/a'), apiRequest('/b')];
    await vi.waitFor(() => expect(release).toBeDefined());
    release(json(200, rotated));
    await Promise.all(requests);
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/auth/refresh'))).toHaveLength(1);
    expect(loadTokens()).toEqual(rotated);
  });
});

describe('uncertain refresh results', () => {
  it.each([new TypeError('offline'), new DOMException('Timed out', 'TimeoutError')])('preserves credentials and never automatically replays failed refresh', async (error) => {
    const fetcher = vi.fn().mockRejectedValue(error); vi.stubGlobal('fetch', fetcher);
    expect(await refreshAccessToken()).toBeNull();
    expect(loadTokens()).toEqual(tokens); expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it('preserves credentials for a gateway HTML response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>Gateway</html>', { status: 502 })));
    await refreshAccessToken(); expect(loadTokens()).toEqual(tokens);
  });
  it('does not overwrite a new login with late rotating refresh', async () => {
    let release!: (res: Response) => void;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise<Response>(resolve => { release = resolve; })));
    const pending = refreshAccessToken();
    const next = { accessToken: 'fictional-new-login', refreshToken: 'fictional-new-login-refresh' };
    saveTokens(next); release(json(200, { accessToken: 'fictional-old-rotated', refreshToken: 'fictional-old-rotated-refresh' }));
    expect(await pending).toBeNull(); expect(loadTokens()).toEqual(next);
  });
});


it('resource not-found 404 does not invalidate the session', async () => {
  const listener = vi.fn(); const off = onUnauthorized(listener);
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(404, { error: 'not-found' })));
  try {
    await expect(apiRequest('/projects/missing')).rejects.toMatchObject({ status: 404, code: 'not-found' });
    expect(loadTokens()).toEqual(tokens);
    expect(listener).not.toHaveBeenCalled();
  } finally { off(); }
});
