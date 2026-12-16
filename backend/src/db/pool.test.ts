import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PoolConfig } from 'pg';

vi.mock('../env', () => ({
  hasDatabase: true,
  env: { databaseUrl: 'postgres://fixture:fixture-secret@localhost/fixture', nodeEnv: 'test' },
}));

// Real pg-pool lifecycle/queue with a transport double: no sockets or database.
vi.mock('pg', async (importOriginal) => {
  const pg = await importOriginal<typeof import('pg')>();
  const { EventEmitter } = await import('node:events');
  class Client extends EventEmitter {
    _queryable = true;
    _ending = false;
    connect(callback: (error?: Error) => void): void { callback(); }
    end(): void { this._ending = true; }
    query(...args: unknown[]): unknown {
      const callback = args.at(-1);
      const result = { rows: [{ ok: true }] };
      if (typeof callback === 'function') return callback(null, result);
      return Promise.resolve(result);
    }
  }
  return { ...pg, Pool: class extends pg.Pool {
    constructor(config: PoolConfig) { super({ ...config, Client } as unknown as PoolConfig); }
  } };
});

import { closeDb, getPool, withActor } from './pool';

afterEach(async () => {
  await closeDb();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('pool resilience', () => {
  it('handles an idle client error, removes only that client and acquires again', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pool = getPool();
    const held = await pool.connect();
    try {
      const broken = await pool.connect();
      broken.release();
      const failure = Object.assign(new Error('fixture-secret'), {
        code: 'ECONNRESET', detail: 'private query', connectionString: 'fixture-secret',
      });
      expect(() => broken.emit('error', failure)).not.toThrow();
      expect(pool.totalCount).toBe(1);
      expect(pool.ending).toBe(false);
      expect(log).toHaveBeenCalledWith(expect.objectContaining({
        event: 'db.pool.idle_error', code: 'ECONNRESET', errorId: expect.any(String),
      }));
      expect(JSON.stringify(log.mock.calls)).not.toMatch(/fixture-secret|private query|connectionString/);
      const recovered = await pool.connect();
      expect(recovered).not.toBe(broken);
      recovered.release();
    } finally {
      held.release();
    }
  });

  it('bounds acquisition from an exhausted pool at 5 s without abandoning a waiter', async () => {
    vi.useFakeTimers();
    const pool = getPool();
    const held = await Promise.all(Array.from({ length: 10 }, () => pool.connect()));
    try {
      const waiting = pool.connect();
      // Attach rejection immediately; no unhandled rejection even in the red run.
      const outcome = waiting.then((client) => { client.release(); return 'acquired'; }, () => 'timed-out');
      expect(pool.waitingCount).toBe(1);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(pool.waitingCount).toBe(0);
      expect(await outcome).toBe('timed-out');
    } finally {
      held.forEach((client) => client.release());
    }
    // pg owns timeout/queue cleanup; no Promise.race or global SQL timeout.
    expect(pool.options.statement_timeout).toBeUndefined();
    const recovered = await pool.connect();
    recovered.release();
  });

  it('propagates transaction callback failures without retrying the callback', async () => {
    const failure = new Error('transaction failed');
    const callback = vi.fn(async () => { throw failure; });
    await expect(withActor(null, callback)).rejects.toBe(failure);
    expect(callback).toHaveBeenCalledTimes(1);
    const client = await getPool().connect();
    client.release();
  });
});
