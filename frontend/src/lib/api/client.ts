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

const API_BASE_URL = (
  (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:8080'
).replace(/\/+$/, '');

export { API_BASE_URL };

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

/** Erro de API com status HTTP e código estável (o `{ error }` do backend). */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ApiError';
  }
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
    const res = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: tokens.refreshToken }),
    });
    const data = await parseBody(res);
    // Logout/login may have happened while the rotating refresh was in flight.
    if (loadTokens()?.refreshToken !== tokens.refreshToken) {
      return { kind: 'unavailable', error: new ApiError(0, 'session-changed') };
    }
    if (!res.ok) {
      const code = errorCode(data, res.status);
      const error = new ApiError(res.status, code, errorMessage(data, code));
      if ((res.status === 401 && (code === 'invalid-refresh' || code === 'not-found')) ||
          ((res.status === 401 || res.status === 403) && code === 'user-disabled')) {
        invalidateSession();
        return { kind: 'invalid', error };
      }
      return { kind: 'unavailable', error };
    }
    if (!data || typeof data !== 'object' ||
        !('accessToken' in data) || typeof data.accessToken !== 'string' || !data.accessToken ||
        !('refreshToken' in data) || typeof data.refreshToken !== 'string' || !data.refreshToken) {
      return { kind: 'unavailable', error: new ApiError(502, 'invalid-refresh-response') };
    }
    saveTokens({ accessToken: data.accessToken, refreshToken: data.refreshToken });
    return { kind: 'renewed', accessToken: data.accessToken };
  } catch {
    // No automatic replay: the server may already have rotated the refresh.
    return { kind: 'unavailable', error: new ApiError(0, 'network', 'Sem conexão com o servidor.') };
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

async function parseBody(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function errorCode(data: unknown, status: number): string {
  if (data && typeof data === 'object' && 'error' in data) {
    return String((data as { error: unknown }).error);
  }
  return `http-${status}`;
}

function errorMessage(data: unknown, fallback: string): string {
  if (data && typeof data === 'object' && 'message' in data) {
    const message = (data as { message: unknown }).message;
    if (typeof message === 'string' && message.trim()) return message;
  }
  return fallback;
}

export async function apiRequest<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { method = 'GET', body, query, auth = true } = options;
  const url = buildUrl(path, query);

  const send = async (token: string | null): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && token) headers.Authorization = `Bearer ${token}`;
    try {
      return await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, 'network', 'Sem conexão com o servidor.');
    }
  };

  const token = auth ? (loadTokens()?.accessToken ?? null) : null;
  let res = await send(token);

  // An unavailable refresh must never reuse the original 401 as invalidation.
  if (res.status === 401 && auth) {
    const result = await refreshOnce();
    if (result.kind !== 'renewed') throw result.error;
    res = await send(result.accessToken);
    if (res.status === 401 && loadTokens()?.accessToken === result.accessToken) {
      invalidateSession();
    }
  }

  if (!res.ok) {
    const data = await parseBody(res);
    const code = errorCode(data, res.status);
    throw new ApiError(res.status, code, errorMessage(data, code));
  }

  return (await parseBody(res)) as T;
}
