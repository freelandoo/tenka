import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  mode: 'ok' as 'ok' | 'connect-hang' | 'query-hang' | 'query-error',
  instances: [] as Array<{ end: ReturnType<typeof vi.fn>; config: Record<string, unknown> }>,
}));
vi.mock('../env', () => ({ env: { databaseUrl: 'postgres://fixture@localhost/test', nodeEnv: 'test' }, hasDatabase: true }));
vi.mock('pg', async () => {
  const { EventEmitter } = await import('node:events');
  return { Client: class extends EventEmitter {
    reject?: (error: Error) => void;
    constructor(public config: Record<string, unknown>) { super(); fixture.instances.push(this); }
    connect() {
      if (fixture.mode === 'connect-hang') return new Promise((_done, fail) => { this.reject = fail; });
      return Promise.resolve();
    }
    query() {
      if (fixture.mode === 'query-hang') return new Promise((_done, fail) => { this.reject = fail; });
      if (fixture.mode === 'query-error') return Promise.reject(new Error('fixture-secret'));
      return Promise.resolve({ rows: [] });
    }
    end = vi.fn(async () => { this.reject?.(new Error('closed')); });
  } };
});
import { probeDb, PROBE_BUDGET_MS } from './probe';
beforeEach(() => { vi.useFakeTimers(); fixture.instances = []; fixture.mode = 'ok'; });
afterEach(() => vi.useRealTimers());
it('uses dedicated native limits and closes on success', async () => {
  expect(await probeDb()).toBe(true);
  expect(fixture.instances[0]!.config).toMatchObject({ connectionTimeoutMillis: 900, statement_timeout: 700, query_timeout: 800 });
  expect(fixture.instances[0]!.end).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
it.each(['connect-hang', 'query-hang'] as const)('closes transport on the shared deadline during %s', async (mode) => {
  fixture.mode = mode;
  const probe = probeDb();
  await vi.advanceTimersByTimeAsync(PROBE_BUDGET_MS);
  expect(await probe).toBe(false);
  expect(fixture.instances[0]!.end).toHaveBeenCalledTimes(1);
  expect(vi.getTimerCount()).toBe(0);
});
it('cleans up a failed query before resolving false', async () => {
  fixture.mode = 'query-error';
  expect(await probeDb()).toBe(false);
  expect(fixture.instances[0]!.end).toHaveBeenCalledTimes(1);
});
