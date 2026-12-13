/**
 * Cliente HTTP do Painel TENKA — fala com o backend próprio (Fastify + JWT),
 * substituindo o supabase-js. Responsabilidades:
 *
 *  - Guardar o par de tokens (access curto + refresh rotativo) em local ou
 *    sessionStorage, conforme o checkbox "Lembrar sessão" da tela de login.
 *  - Anexar `Authorization: Bearer <access>` a cada request autenticado.
 *  - Renovar o access token de forma transparente num 401 (single-flight:
 *    várias chamadas simultâneas compartilham uma única renovação) e repetir a
 *    request uma vez.
 *  - Quando a credencial é invalidada, limpar a sessão e avisar os interessados
 *    (o AuthContext desloga e mostra "sua sessão expirou").
 *
 * Nenhum dado de domínio é persistido em storage — só os tokens de sessão.
 */

import { API_BASE_URL } from './config';
import { ApiError } from './errors';
import { fetchJson, withDeadline, waitForSignal, reportTransport, UNCERTAIN_MESSAGE } from './transport';
import { requestTimeoutMs } from './requestBudget';
export { API_BASE_URL, ApiError };

/**
 * O cliente sempre tem uma base URL (cai para localhost:8080 em dev), então
 * o painel nunca fica "sem configuração". Mantido como constante para as telas
 * que antes ramificavam em `isSupabaseConfigured`.
 */
export const isApiConfigured = true;

const REMEMBER_KEY = 'tenka:painel:remember';
const ACCESS_KEY = 'tenka:painel:access';
const REFRESH_KEY = 'tenka:painel:refresh';

export interface Tokens {
  accessToken: string;
  refreshToken: string;
}

function shouldRemember(): boolean {
  try {
    return localStorage.getItem(REMEMBER_KEY) !== '0';
  } catch {
    return true;
  }
}

/** Grava a preferência do checkbox antes do login definir onde os tokens vão. */
export function setRememberSession(remember: boolean): void {
  try {
    localStorage.setItem(REMEMBER_KEY, remember ? '1' : '0');
  } catch {
    /* storage indisponível (modo privado) — sessão fica em memória */
  }
}

function primaryStore(): Storage {
  return shouldRemember() ? localStorage : sessionStorage;
}

export function saveTokens(tokens: Tokens): void {
  try {
    const store = primaryStore();
    const other = store === localStorage ? sessionStorage : localStorage;
    store.setItem(ACCESS_KEY, tokens.accessToken);
    store.setItem(REFRESH_KEY, tokens.refreshToken);
    // Não deixa um par órfão no outro storage se a preferência mudou.
    other.removeItem(ACCESS_KEY);
    other.removeItem(REFRESH_KEY);
  } catch {
    /* ignore */
  }
}

function readAny(key: string): string | null {
  try {
    return localStorage.getItem(key) ?? sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function loadTokens(): Tokens | null {
  const accessToken = readAny(ACCESS_KEY);
  const refreshToken = readAny(REFRESH_KEY);
  return accessToken && refreshToken ? { accessToken, refreshToken } : null;
}

export function clearTokens(): void {
  try {
    for (const store of [localStorage, sessionStorage]) {
      store.removeItem(ACCESS_KEY);
      store.removeItem(REFRESH_KEY);
    }
  } catch {
    /* ignore */
  }
}

// --- Aviso de sessão morta ---------------------------------------------------
// O AuthContext se inscreve para deslogar quando o refresh falha de vez.
type Listener = () => void;
const unauthorizedListeners = new Set<Listener>();

export function onUnauthorized(fn: Listener): () => void {
  unauthorizedListeners.add(fn);
  return () => {
    unauthorizedListeners.delete(fn);
  };
}

function notifyUnauthorized(): void {
  for (const fn of unauthorizedListeners) fn();
}

// --- Renovação de token (single-flight) --------------------------------------
type RefreshResult =
  | { kind: 'renewed'; accessToken: string }
  | { kind: 'invalid'; error: ApiError }
  | { kind: 'unavailable'; error: ApiError };

let refreshing: Promise<RefreshResult> | null = null;

function invalidateSession(): void {
  clearTokens();
  notifyUnauthorized();
}

async function doRefresh(): Promise<RefreshResult> {
  const tokens = loadTokens();
  if (!tokens) return { kind: 'invalid', error: new ApiError(401, 'no-session') };
  try {
    const { data } = await withDeadline(signal => fetchJson(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokens.refreshToken }),
    }, signal), 15_000);
    if (loadTokens()?.refreshToken !== tokens.refreshToken) {
      return { kind: 'unavailable', error: new ApiError(0, 'session-changed') };
    }
    if (!data || typeof data !== 'object' ||
        !('accessToken' in data) || typeof data.accessToken !== 'string' || !data.accessToken ||
        !('refreshToken' in data) || typeof data.refreshToken !== 'string' || !data.refreshToken) {
      return { kind: 'unavailable', error: new ApiError(502, 'invalid-refresh-response') };
    }
    saveTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
    return { kind: 'renewed', accessToken: data.accessToken };
  } catch (caught) {
    const error = caught instanceof ApiError ? caught : new ApiError(0, 'network', 'Sem conexão com o servidor.');
    if (loadTokens()?.refreshToken !== tokens.refreshToken) {
      return { kind: 'unavailable', error: new ApiError(0, 'session-changed') };
    }
    if ((error.status === 401 && ['invalid-refresh', 'not-found', 'user-disabled'].includes(error.code)) ||
        (error.status === 403 && error.code === 'user-disabled')) {
      invalidateSession();
      return { kind: 'invalid', error };
    }
    // No automatic replay: the server may already have rotated the refresh.
    reportTransport({ type: 'failure', error });
    return { kind: 'unavailable', error };
  }
}

function refreshOnce(): Promise<RefreshResult> {
  if (!refreshing) {
    refreshing = doRefresh().finally(() => { refreshing = null; });
  }
  return refreshing;
}

/** Compatibility for SSE: null means no new token, not proof of invalidation. */
export async function refreshAccessToken(): Promise<string | null> {
  const result = await refreshOnce();
  return result.kind === 'renewed' ? result.accessToken : null;
}

// --- Request -----------------------------------------------------------------
export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  query?: Record<string, string | number | undefined>;
  /** `false` para rotas públicas (login/refresh) — não anexa nem renova token. */
  auth?: boolean;
  signal?: AbortSignal;
  /** Full request budget; null only for audited unbounded legacy operations. */
  timeoutMs?: number | null;
}

function buildUrl(path: string, query?: RequestOptions['query']): string {
  const url = new URL(API_BASE_URL + path);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) url.searchParams.set(key, String(value));
    }
  }
  return url.toString();
}

export async function apiRequest<T = unknown>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, query, auth = true } = options;
  const url = buildUrl(path, query);
  try {
    const result = await withDeadline(async signal => {
      const send = (token: string | null) => {
        const headers: Record<string, string> = {};
        if (body !== undefined) headers['Content-Type'] = 'application/json';
        if (auth && token) headers.Authorization = `Bearer ${token}`;
        return fetchJson(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined }, signal);
      };
      const token = auth ? loadTokens()?.accessToken ?? null : null;
      try {
        return await send(token);
      } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401 || !auth) throw error;
        if (signal.aborted) throw signal.reason;
        const refreshed = await waitForSignal(refreshOnce(), signal);
        if (signal.aborted) throw signal.reason;
        if (refreshed.kind !== 'renewed') throw refreshed.error;
        try { return await send(refreshed.accessToken); } catch (retryError) {
          if (retryError instanceof ApiError && retryError.status === 401 && loadTokens()?.accessToken === refreshed.accessToken) invalidateSession();
          throw retryError;
        }
      }
    }, options.timeoutMs === undefined ? requestTimeoutMs(path, method) : options.timeoutMs, options.signal);
    reportTransport({ type: 'success' });
    return result.data as T;
  } catch (caught) {
    const error = caught instanceof ApiError ? caught : new ApiError(0, 'network', 'Sem conexão com o servidor.');
    if (method !== 'GET' && ['timeout', 'network'].includes(error.code)) {
      error.outcomeUnknown = true;
      error.message = UNCERTAIN_MESSAGE;
    }
    if (error.code !== 'cancelled' && error.code !== 'session-changed') reportTransport({ type: 'failure', error });
    throw error;
  }
}
