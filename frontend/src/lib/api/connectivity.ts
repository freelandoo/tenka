import { API_BASE_URL } from './config';
import { fetchJson, isAvailabilityFailure, subscribeTransport, withDeadline } from './transport';
import type { ApiError } from './errors';
export type ConnectionPhase = 'healthy' | 'offline' | 'unavailable' | 'reconnecting' | 'recovered';
export interface ConnectionState { phase: ConnectionPhase; uncertain: boolean }
let state: ConnectionState = { phase: 'healthy', uncertain: false };
const listeners = new Set<() => void>();
let users = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let probe: AbortController | undefined;
let unsubscribe: (() => void) | undefined;
let delay = 5000;
let notBefore = 0;
const online = () => navigator.onLine !== false;
const visible = () => document.visibilityState !== 'hidden';
function setState(next: ConnectionState) {
  if (next.phase === state.phase && next.uncertain === state.uncertain) return;
  state = next;
  for (const listener of listeners) listener();
}
export const getConnectionState = () => state;
export function subscribeConnection(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
function clearTimer() { clearTimeout(timer); timer = undefined; }
function stopProbe() { probe?.abort(); }
function needsProbe() { return state.phase !== 'healthy' && state.phase !== 'recovered'; }
function schedule(wait = delay) {
  if (!users || !online() || !visible() || probe || timer || !needsProbe()) return;
  timer = setTimeout(() => {
    timer = undefined;
    if (Date.now() < notBefore) schedule();
    else void checkReadiness();
  }, Math.min(2_147_483_647, Math.max(wait, notBefore - Date.now())));
}
function unavailable(error?: ApiError) {
  if (error?.retryAfterSeconds) notBefore = Math.max(notBefore, Date.now() + error.retryAfterSeconds * 1000);
  setState({ phase: online() ? 'unavailable' : 'offline', uncertain: state.uncertain || error?.outcomeUnknown === true || error?.code === 'operation-uncertain' });
  // Extend an existing timer to honor a newly observed Retry-After.
  if (notBefore > Date.now()) clearTimer();
  schedule();
}
async function checkReadiness() {
  if (!users || probe || !online() || !visible() || !needsProbe()) return;
  const current = new AbortController();
  probe = current;
  setState({ ...state, phase: 'reconnecting' });
  try {
    const { data } = await withDeadline(signal => fetchJson(`${API_BASE_URL}/ready`, { cache: 'no-store' }, signal), 3000, current.signal);
    if (current.signal.aborted || !users) return;
    const ready = data as { status?: unknown; db?: unknown; state?: unknown } | null;
    if (ready?.status === 'ready' && ready.db === true && (ready.state === undefined || ready.state === 'ready')) {
      delay = 5000; notBefore = 0;
      setState({ ...state, phase: 'recovered' });
    } else {
      setState({ ...state, phase: 'unavailable' });
      delay = Math.min(30_000, delay * 2);
    }
  } catch (caught) {
    if (current.signal.aborted || !users) return;
    const error = caught as ApiError;
    if (error.retryAfterSeconds) notBefore = Math.max(notBefore, Date.now() + error.retryAfterSeconds * 1000);
    setState({ ...state, phase: online() ? 'unavailable' : 'offline' });
    delay = Math.min(30_000, delay * 2);
  } finally {
    if (probe === current) probe = undefined;
    if (users) schedule();
  }
}
function environmentChanged() {
  if (!online()) {
    clearTimer(); stopProbe();
    setState({ ...state, phase: 'offline' });
    return;
  }
  if (!visible()) { clearTimer(); stopProbe(); return; }
  if (needsProbe()) {
    setState({ ...state, phase: 'unavailable' });
    schedule(0);
  }
}
/** One monitor for mounted panel consumers, no activity on the public site. */
export function activateConnectivity(): () => void {
  if (++users === 1) {
    window.addEventListener('offline', environmentChanged);
    window.addEventListener('online', environmentChanged);
    document.addEventListener('visibilitychange', environmentChanged);
    unsubscribe = subscribeTransport(event => {
      if (event.type !== 'failure') return; // A single resource success is not API readiness.
      if (event.error.outcomeUnknown || event.error.code === 'operation-uncertain') setState({ ...state, uncertain: true });
      if (isAvailabilityFailure(event.error)) unavailable(event.error);
    });
    if (!online()) setState({ ...state, phase: 'offline' });
    schedule();
  }
  let active = true;
  return () => {
    if (!active) return;
    active = false;
    if (--users > 0) return;
    clearTimer(); stopProbe();
    window.removeEventListener('offline', environmentChanged);
    window.removeEventListener('online', environmentChanged);
    document.removeEventListener('visibilitychange', environmentChanged);
    unsubscribe?.(); unsubscribe = undefined;
    delay = 5000; notBefore = 0;
    setState({ phase: 'healthy', uncertain: false });
  };
}
export function dismissConnectionNotice() {
  if (state.phase === 'recovered' || state.phase === 'healthy') setState({ phase: 'healthy', uncertain: false });
}
