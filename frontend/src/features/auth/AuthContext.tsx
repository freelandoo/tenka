/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, loadTokens, onUnauthorized } from '../../lib/api/client';
import type { PanelRole, ProfileRow } from '../../lib/supabase/database.types';
import * as auth from './authService';
import { ConnectionStatus } from '../../components/connectivity/ConnectionStatus';

export type AuthStatus = 'loading' | 'unavailable' | 'signed-out' | 'signed-in';

export interface SignInResult {
  ok: boolean;
  /** Código estável para a UI mapear mensagens. */
  error?: 'invalid-credentials' | 'user-disabled' | 'network' | 'unknown';
}

/**
 * Sessão enxuta derivada do perfil — mantém a forma `{ user: { id, email } }`
 * que os consumidores (NotificationsContext, SettingsPage) já esperavam do
 * supabase-js, sem arrastar o SDK.
 */
export interface AuthSession {
  user: { id: string; email: string | null };
}

interface AuthContextValue {
  status: AuthStatus;
  session: AuthSession | null;
  profile: ProfileRow | null;
  /** Papel efetivo da sessão — `null` enquanto o perfil não chegou. */
  role: PanelRole | null;
  /** Administrador ATIVO: manda na área /painel/admin. */
  isAdmin: boolean;
  /** Gente da TENKA (admin ou equipe): vê a operação. */
  isStaff: boolean;
  /** Conta de cliente: vê só a própria conta, no portal. */
  isClient: boolean;
  /** Sessão anterior expirou (para mensagem na tela de login). */
  sessionExpired: boolean;
  signIn(email: string, password: string, remember: boolean): Promise<SignInResult>;
  signOut(): Promise<void>;
  refreshProfile(): Promise<void>;
  retrySession(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function sessionFromProfile(profile: ProfileRow | null): AuthSession | null {
  return profile ? { user: { id: profile.id, email: profile.email } } : null;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  // Se há tokens guardados, começa carregando (valida via /auth/me); senão já
  // está deslogado.
  const [status, setStatus] = useState<AuthStatus>(() =>
    loadTokens() ? 'loading' : 'signed-out',
  );
  const [profile, setProfile] = useState<ProfileRow | null>(null);
  const [sessionExpired, setSessionExpired] = useState(false);
  const hadSessionRef = useRef(false);

  const requestVersion = useRef(0);
  const profileRequest = useRef<AbortController | null>(null);

  const verifySession = useCallback(async () => {
    const version = ++requestVersion.current;
    profileRequest.current?.abort();
    if (!loadTokens()) {
      setProfile(null);
      setStatus('signed-out');
      return;
    }
    if (!hadSessionRef.current) setStatus('loading');
    const controller = new AbortController();
    profileRequest.current = controller;
    try {
      const next = await auth.me(controller.signal);
      if (version !== requestVersion.current) return;
      hadSessionRef.current = true;
      setProfile(next);
      setStatus('signed-in');
    } catch {
      if (version !== requestVersion.current) return;
      // Only the transport's confirmed invalidation (or logout) removes tokens.
      // A verified profile remains mounted during temporary unavailability.
      if (!loadTokens()) {
        hadSessionRef.current = false;
        setProfile(null);
        setStatus('signed-out');
      } else if (!hadSessionRef.current) {
        setStatus('unavailable');
      }
    } finally {
      if (profileRequest.current === controller) profileRequest.current = null;
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onUnauthorized(() => {
      ++requestVersion.current;
      profileRequest.current?.abort();
      if (hadSessionRef.current) setSessionExpired(true);
      hadSessionRef.current = false;
      setProfile(null);
      setStatus('signed-out');
    });
    if (loadTokens()) void verifySession();
    return () => {
      ++requestVersion.current;
      profileRequest.current?.abort();
      unsubscribe();
    };
  }, [verifySession]);

  const signIn = useCallback(
    async (email: string, password: string, remember: boolean): Promise<SignInResult> => {
      const version = ++requestVersion.current;
      profileRequest.current?.abort();
      try {
        const next = await auth.login(email, password, remember);
        if (version !== requestVersion.current) return { ok: false, error: 'unknown' };
        hadSessionRef.current = true;
        setSessionExpired(false);
        setProfile(next);
        setStatus('signed-in');
        return { ok: true };
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.code === 'network') return { ok: false, error: 'network' };
          if (error.code === 'user-disabled') return { ok: false, error: 'user-disabled' };
          if (error.code === 'invalid-credentials') {
            return { ok: false, error: 'invalid-credentials' };
          }
          return { ok: false, error: 'unknown' };
        }
        return { ok: false, error: 'unknown' };
      }
    },
    [],
  );

  const signOut = useCallback(async () => {
    ++requestVersion.current;
    profileRequest.current?.abort();
    hadSessionRef.current = false;
    setProfile(null);
    setStatus('signed-out');
    await auth.logout();
  }, []);

  const refreshProfile = verifySession;

  const value = useMemo<AuthContextValue>(() => {
    // Conta desativada não tem papel — o backend já a barra, e aqui a UI some
    // junto (nada de menu de admin piscando antes do 401).
    const active = profile?.active === true;
    const role = active ? profile!.role : null;
    return {
      status,
      session: sessionFromProfile(profile),
      profile,
      role,
      isAdmin: role === 'admin',
      isStaff: role === 'admin' || role === 'staff',
      isClient: role === 'client',
      sessionExpired,
      signIn,
      signOut,
      refreshProfile,
      retrySession: verifySession,
    };
  }, [status, profile, sessionExpired, signIn, signOut, refreshProfile, verifySession]);

  return <AuthContext.Provider value={value}><ConnectionStatus active={status !== 'signed-out'} monitorOnly={status === 'signed-in'} />{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth deve ser usado dentro de <AuthProvider>.');
  return ctx;
}
