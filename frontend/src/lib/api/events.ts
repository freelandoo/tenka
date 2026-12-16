import { API_BASE_URL, loadTokens, refreshAccessToken } from './client';

/**
 * Cliente de realtime (SSE) do painel — substitui as assinaturas
 * `postgres_changes` do supabase-js. Uma ÚNICA conexão `EventSource` é
 * compartilhada por todos os consumidores (Kanban, sino, diárias); cada um se
 * inscreve nos tipos de mudança que lhe interessam e recebe um callback para
 * refazer o próprio fetch.
 *
 * O access token viaja na query (o EventSource não aceita cabeçalhos). Como ele
 * expira (15 min), num erro de conexão renovamos o token antes de reabrir — daí
 * a dependência do `refreshAccessToken` do apiClient.
 */

export type ChangeType =
  | 'projects'
  | 'project_assignees'
  | 'daily_tasks'
  | 'notifications'
  | 'project_notes'
  | 'wa_conversations'
  | 'wa_messages'
  | 'clients'
  | 'costs'
  | 'subscription_payments'
  | 'store_charge_payments'
  | 'project_subscriptions'
  | 'asaas_checkout_sessions'
  | 'project_payments'
  | 'client_services';

/**
 * Carga do evento. O backend manda só um sinal — quem recebe refaz o próprio
 * fetch. `c` (conversa) vem nos eventos de `wa_messages` para a thread aberta
 * ignorar mensagem de outra conversa em vez de recarregar à toa.
 */
export interface ChangePayload {
  t: ChangeType;
  u?: string;
  c?: string;
}

type Handler = (payload: ChangePayload) => void;

const handlers = new Map<ChangeType, Set<Handler>>();
let source: EventSource | null = null;
let refCount = 0;
let reconnectTimer: number | null = null;

function dispatch(payload: ChangePayload): void {
  const set = handlers.get(payload.t);
  if (!set) return;
  for (const handler of set) {
    try {
      handler(payload);
    } catch {
      /* um consumidor não pode derrubar os outros */
    }
  }
}

function open(): void {
  // jsdom/SSR não têm EventSource — o realtime simplesmente não conecta lá.
  if (typeof EventSource === 'undefined') return;
  if (source) return;
  const tokens = loadTokens();
  if (!tokens) return; // sem sessão: nada a ouvir

  const url = `${API_BASE_URL}/events?token=${encodeURIComponent(tokens.accessToken)}`;
  const es = new EventSource(url);
  es.onmessage = (ev) => {
    try {
      const data = JSON.parse(ev.data) as ChangePayload | { t: 'hello' };
      if (data.t && data.t !== 'hello') dispatch(data as ChangePayload);
    } catch {
      /* payload inesperado — ignora */
    }
  };
  es.onerror = () => {
    // Gerimos a reconexão manualmente (com renovação de token), então cortamos
    // o retry embutido do EventSource fechando-o aqui.
    es.close();
    source = null;
    scheduleReopen();
  };
  source = es;
}

function scheduleReopen(): void {
  if (reconnectTimer !== null || refCount === 0) return;
  reconnectTimer = window.setTimeout(async () => {
    reconnectTimer = null;
    if (refCount === 0) return;
    // O token pode ter expirado (foi ele que derrubou o stream) — renova antes.
    const renewed = await refreshAccessToken();
    // null também pode ser uma falha transitória com rotação incerta.
    // Não reabre com o token antigo nem repete refresh por timer nesse caso.
    if (renewed && refCount > 0) open();
  }, 3000);
}

/**
 * Inscreve um handler nos tipos de mudança dados. Retorna a função de cancelar.
 * Abre a conexão na primeira inscrição e a fecha quando a última sai.
 */
export function subscribeRealtime(types: ChangeType[], handler: Handler): () => void {
  for (const type of types) {
    let set = handlers.get(type);
    if (!set) {
      set = new Set();
      handlers.set(type, set);
    }
    set.add(handler);
  }
  refCount += 1;
  open();

  return () => {
    for (const type of types) handlers.get(type)?.delete(handler);
    refCount -= 1;
    if (refCount <= 0) {
      refCount = 0;
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (source) {
        source.close();
        source = null;
      }
    }
  };
}
