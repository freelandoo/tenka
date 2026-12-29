import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './AuthContext';
import { RequireAuth, RequireAdmin, RequireStaff, RequireClient } from './guards';
import * as auth from './authService';
import { ApiError, saveTokens, loadTokens } from '../../lib/api/client';
vi.mock('./authService', () => ({ me: vi.fn(), login: vi.fn(), logout: vi.fn() }));
const profile = { id: 'fictional-user', name: 'Conta de teste', email: null, role: 'staff' as const, active: true, avatar_url: null, client_id: null, created_at: '', updated_at: '' };
let value: ReturnType<typeof useAuth>;
function Probe() {
  value = useAuth();
  const location = useLocation();
  return <><output>{value.status}</output><output aria-label="Rota atual">{location.pathname}</output></>;
}
function mount(Guard = RequireAuth) {
  return render(
    <MemoryRouter initialEntries={['/protected']}>
      <AuthProvider>
        <Probe />
        <Routes>
          <Route path="/protected" element={
            <Guard><input aria-label="Formulário" defaultValue="rascunho" /></Guard>
          } />
          <Route path="/painel/login" element={<p>Login</p>} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  );
}
beforeEach(() => { vi.resetAllMocks(); localStorage.clear(); sessionStorage.clear(); saveTokens({ accessToken: 'fictional-access', refreshToken: 'fictional-refresh' }); });
describe('recoverable bootstrap', () => {
  it('blocks on unavailable me, keeps tokens, recovers explicitly', async () => {
    vi.mocked(auth.me).mockRejectedValueOnce(new ApiError(503, 'http-503')).mockResolvedValueOnce(profile);
    mount();
    await waitFor(() => expect(value.status).toBe('unavailable'));
    expect(screen.queryByLabelText('Formulário')).not.toBeInTheDocument();
    expect(loadTokens()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
    await screen.findByLabelText('Formulário');
    expect(value.profile).toEqual(profile);
    expect(screen.getByLabelText('Rota atual')).toHaveTextContent('/protected');
  });
  it('keeps verified profile and mounted form when revalidation is unavailable', async () => {
    vi.mocked(auth.me).mockResolvedValueOnce(profile).mockRejectedValueOnce(new ApiError(0, 'network'));
    mount();
    const input = await screen.findByLabelText('Formulário');
    fireEvent.change(input, { target: { value: 'rascunho preservado' } });
    await act(async () => { await value.refreshProfile(); });
    expect(value.status).toBe('signed-in'); expect(value.profile).toEqual(profile);
    expect(screen.getByLabelText('Formulário')).toBe(input);
    expect(input).toHaveValue('rascunho preservado');
  });
});

it('ignores profile response that arrives after explicit logout', async () => {
  let release!: (result: typeof profile) => void;
  vi.mocked(auth.me).mockImplementation(() => new Promise(resolve => { release = resolve; }));
  mount();
  await act(async () => { await value.signOut(); });
  await act(async () => { release(profile); });
  expect(value.status).toBe('signed-out'); expect(value.profile).toBeNull();
  expect(screen.queryByLabelText('Formulário')).not.toBeInTheDocument();
});


it.each([
  ['admin', RequireAdmin], ['staff', RequireStaff], ['client', RequireClient],
] as const)('recovers %s bootstrap only after confirming the profile', async (role, Guard) => {
  vi.mocked(auth.me).mockRejectedValueOnce(new ApiError(0, 'network'))
    .mockResolvedValueOnce({ ...profile, role });
  mount(Guard);
  await screen.findByRole('button', { name: 'Tentar novamente' });
  expect(value.profile).toBeNull(); expect(value.role).toBeNull();
  expect(screen.queryByLabelText('Formulário')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
  await screen.findByLabelText('Formulário');
  expect(value.role).toBe(role);
});
