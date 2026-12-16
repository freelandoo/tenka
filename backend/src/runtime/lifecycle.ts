import { setTimeout as delay } from 'node:timers/promises';
import { isTransientConnectionError } from './errors';

export type RuntimeState = 'starting' | 'ready' | 'degraded' | 'draining' | 'failed';
export interface BootConnection { release(): void }
export interface RuntimeDependencies<C extends BootConnection> {
  validate(): void;
  acquire(): Promise<C>;
  migrate(client: C): Promise<unknown>;
  startJobs(): void;
  probe(): Promise<boolean>;
  now?: () => number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  random?: () => number;
}

/** Owns schema readiness and one boot only; job drain remains a separate phase. */
export class Runtime<C extends BootConnection = BootConnection> {
  state: RuntimeState = 'starting';
  lastDb = false;
  private schemaReady = false;
  private bootPromise?: Promise<void>;
  private probePromise?: Promise<boolean>;
  private observedAt = -Infinity;
  private abort = new AbortController();
  private now: () => number;

  constructor(private deps: RuntimeDependencies<C>) { this.now = deps.now ?? (() => performance.now()); }

  start(): Promise<void> {
    return this.bootPromise ??= this.boot();
  }

  private async boot(): Promise<void> {
    try {
      this.deps.validate();
      const deadline = this.now() + 90_000;
      let attempt = 0;
      let client: C;
      for (;;) {
        if (this.abort.signal.aborted) return;
        try { client = await this.deps.acquire(); break; }
        catch (error) {
          if (!isTransientConnectionError(error)) throw error;
          const backoff = Math.min(5_000, 250 * 2 ** Math.min(attempt++, 5));
          const wait = Math.round(backoff * (0.5 + (this.deps.random ?? Math.random)() * 0.5));
          // Each native acquisition can use up to 5 s. Never begin an attempt
          // whose acquisition budget would exceed the startup deadline.
          if (this.now() + wait + 5_000 > deadline) {
            throw Object.assign(new Error('Startup connection budget exhausted'), { code: 'STARTUP_TIMEOUT' });
          }
          await (this.deps.sleep ?? ((ms, signal) => delay(ms, undefined, { signal })))(wait, this.abort.signal);
        }
      }
      try {
        if (this.abort.signal.aborted) return;
        // Once acquired, migrations run once. Any SQL/transport failure here is
        // fatal: replay could repeat a partially applied/uncertain migration.
        await this.deps.migrate(client);
      } finally { client.release(); }
      if (this.abort.signal.aborted) return;
      this.schemaReady = true;
      this.deps.startJobs();
      this.state = 'ready';
      this.lastDb = true;
      this.observedAt = -Infinity; // first readiness checks a fresh connection
    } catch (error) {
      if (this.abort.signal.aborted) return;
      this.state = 'failed';
      this.lastDb = false;
      throw error;
    }
  }

  async ready(): Promise<boolean> {
    if (!this.schemaReady || this.state === 'draining' || this.state === 'failed') return false;
    if (this.probePromise) return this.probePromise;
    if (this.now() - this.observedAt < 2_000) return this.lastDb;
    this.probePromise = (async () => {
      try { this.lastDb = await this.deps.probe(); }
      catch { this.lastDb = false; }
      this.observedAt = this.now();
      // A probe completing after drain must never reopen the gate.
      if (this.state === 'draining' || this.state === 'failed') return false;
      this.state = this.lastDb ? 'ready' : 'degraded';
      return this.lastDb;
    })().finally(() => { this.probePromise = undefined; });
    return this.probePromise;
  }

  drain(): void {
    this.state = 'draining';
    this.abort.abort();
  }
}
