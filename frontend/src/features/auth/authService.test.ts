import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { logout } from './authService';
import { loadTokens, saveTokens, refreshAccessToken } from '../../lib/api/client';
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); saveTokens({ accessToken: 'fictional-access', refreshToken: 'fictional-refresh' }); });
afterEach(() => vi.unstubAllGlobals());
it('explicit logout clears tokens immediately even if server is unavailable', async () => {
  let reject!: (error: Error) => void;
  vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise((_resolve, fail) => { reject = fail; })));
  const pending = logout();
  expect(loadTokens()).toBeNull();
  reject(new TypeError('offline')); await pending;
  expect(loadTokens()).toBeNull();
});
it('late refresh cannot restore a logged out session', async () => {
  let release!: (result: Response) => void;
  vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string) => url.endsWith('/auth/refresh')
    ? new Promise<Response>(resolve => { release = resolve; })
    : Promise.resolve(new Response(null, { status: 204 }))));
  const pending = refreshAccessToken(); await logout();
  release(new Response(JSON.stringify({ accessToken: 'fictional-late', refreshToken: 'fictional-late-refresh' }), { status: 200 }));
  expect(await pending).toBeNull(); expect(loadTokens()).toBeNull();
});
