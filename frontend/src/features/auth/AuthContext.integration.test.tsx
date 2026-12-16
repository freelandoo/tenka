import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { loadTokens } from '../../lib/api/client';

const profile = { id: 'fictional-user', name: 'Conta fictícia', email: null, role: 'staff', active: true, avatar_url: null, client_id: null, created_at: '', updated_at: '' };
let auth: ReturnType<typeof useAuth>;
function Probe() { auth = useAuth(); return null; }
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => vi.unstubAllGlobals());

it('real authService login cannot persist tokens after context signOut', async () => {
  let release!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise<Response>(resolve => { release = resolve; })));
  render(<AuthProvider><Probe /></AuthProvider>);
  let pending!: ReturnType<typeof auth.signIn>;
  act(() => { pending = auth.signIn('fictional@example.test', 'fictional-password', true); });
  await act(async () => { await auth.signOut(); });
  await act(async () => {
    release(new Response(JSON.stringify({ profile, accessToken: 'fictional-late-access', refreshToken: 'fictional-late-refresh' }), { status: 200 }));
    await pending;
  });
  expect(auth.status).toBe('signed-out');
  expect(auth.profile).toBeNull();
  expect(loadTokens()).toBeNull();
});

it('persists a current login through real authService and context', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ profile, accessToken: 'fictional-current-access', refreshToken: 'fictional-current-refresh' }), { status: 200 })));
  render(<AuthProvider><Probe /></AuthProvider>);
  await act(async () => {
    expect(await auth.signIn('fictional@example.test', 'fictional-password', false)).toEqual({ ok: true });
  });
  expect(auth.status).toBe('signed-in');
  expect(auth.profile?.id).toBe(profile.id);
  expect(loadTokens()?.accessToken).toBe('fictional-current-access');
});

it('does not let an older login overwrite a newer successful login', async () => {
  let releaseOlder!: (response: Response) => void;
  vi.stubGlobal('fetch', vi.fn()
    .mockImplementationOnce(() => new Promise<Response>(resolve => { releaseOlder = resolve; }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ profile, accessToken: 'fictional-newer-access', refreshToken: 'fictional-newer-refresh' }), { status: 200 })));
  render(<AuthProvider><Probe /></AuthProvider>);
  let older!: ReturnType<typeof auth.signIn>;
  act(() => { older = auth.signIn('older@example.test', 'fictional-password', true); });
  await act(async () => { await auth.signIn('newer@example.test', 'fictional-password', false); });
  await act(async () => {
    releaseOlder(new Response(JSON.stringify({ profile: { ...profile, id: 'fictional-older-user' }, accessToken: 'fictional-older-access', refreshToken: 'fictional-older-refresh' }), { status: 200 }));
    await older;
  });
  expect(auth.status).toBe('signed-in');
  expect(auth.profile?.id).toBe(profile.id);
  expect(loadTokens()?.accessToken).toBe('fictional-newer-access');
});

it('cancels a real bootstrap request when the provider unmounts, without reporting network failure', async () => {
  const { saveTokens } = await import('../../lib/api/client');
  const { subscribeTransport } = await import('../../lib/api/transport');
  saveTokens({ accessToken: 'fictional-bootstrap', refreshToken: 'fictional-bootstrap-refresh' });
  let signal!: AbortSignal;
  vi.stubGlobal('fetch', vi.fn().mockImplementation((_url, init: RequestInit) => {
    signal = init.signal!;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
  }));
  const listener = vi.fn(); const off = subscribeTransport(listener);
  try {
    const view = render(<AuthProvider><Probe /></AuthProvider>);
    view.unmount();
    await act(async () => { await Promise.resolve(); });
    expect(signal.aborted).toBe(true);
    expect(listener).not.toHaveBeenCalled();
    expect(loadTokens()).not.toBeNull();
  } finally { off(); }
});
