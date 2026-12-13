import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client } from 'pg';

// Explicit opt-in only. Never reads DATABASE_URL or a local/production .env.
vi.mock('../env', () => {
  const databaseUrl = process.env.TENKA_RESILIENCE_TEST_DATABASE_URL ?? '';
  if (databaseUrl) {
    const target = new URL(databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(target.protocol)
      || !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname)
      || target.pathname !== '/tenka_resilience_b1_test'
      || target.search || target.hash) {
      throw new Error('Resilience integration requires the disposable loopback test database.');
    }
  }
  return { hasDatabase: Boolean(databaseUrl), env: { databaseUrl, nodeEnv: 'test' } };
});

import { closeDb, getPool, withActor } from './pool';
import { probeDb } from './probe';

afterEach(async () => {
  await closeDb();
  vi.restoreAllMocks();
});

describe.skipIf(!process.env.TENKA_RESILIENCE_TEST_DATABASE_URL)('pool against disposable Postgres', () => {
  it('readiness uses a separate connection when every normal pool slot is held', async () => {
    const pool = getPool();
    const held = await Promise.all(Array.from({ length: 10 }, () => pool.connect()));
    try {
      const start = performance.now();
      expect(await probeDb()).toBe(true);
      expect(performance.now() - start).toBeLessThan(2_000);
      expect(pool.totalCount).toBe(10);
      expect(pool.waitingCount).toBe(0);
    } finally {
      held.forEach((client) => client.release());
    }
    const { rows } = await pool.query<{ count: number }>(
      "select count(*)::int as count from pg_stat_activity where application_name = 'tenka-readiness'",
    );
    expect(rows[0]!.count).toBe(0);
  });
  it('survives termination of a real idle connection and acquires a replacement', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pool = getPool();
    const client = await pool.connect();
    const { rows } = await client.query<{ pid: number }>('select pg_backend_pid() as pid');
    client.release();
    const control = new Client({
      connectionString: process.env.TENKA_RESILIENCE_TEST_DATABASE_URL,
      connectionTimeoutMillis: 5_000,
    });
    try {
      await control.connect();
      await control.query('select pg_terminate_backend($1)', [rows[0]!.pid]);
      await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.objectContaining({
        event: 'db.pool.idle_error', code: '57P01',
      })), { timeout: 2_000 });
      expect(pool.ending).toBe(false);
      const recovered = await pool.query<{ pid: number }>('select pg_backend_pid() as pid');
      expect(recovered.rows[0]!.pid).not.toBe(rows[0]!.pid);
    } finally {
      await control.end();
    }
  });

  it('times out an exhausted real pool, then recovers without a stranded waiter', async () => {
    const pool = getPool();
    const held = await Promise.all(Array.from({ length: 10 }, () => pool.connect()));
    try {
      const started = performance.now();
      await expect(pool.connect()).rejects.toThrow(/timeout/i);
      expect(performance.now() - started).toBeGreaterThanOrEqual(4_900);
      expect(performance.now() - started).toBeLessThan(6_000);
      expect(pool.waitingCount).toBe(0);
    } finally {
      held.forEach((client) => client.release());
    }
    await expect(pool.query('select 1')).resolves.toHaveProperty('rowCount', 1);
  }, 10_000);

  it('propagates a real SQL error once, rolls back and leaves the pool usable', async () => {
    const callback = vi.fn(async (client: import('pg').PoolClient) => {
      await client.query('select * from tenka_resilience_deliberately_missing_table');
    });
    await expect(withActor(null, callback)).rejects.toMatchObject({ code: '42P01' });
    expect(callback).toHaveBeenCalledTimes(1);
    const { rows } = await getPool().query('show statement_timeout');
    expect(rows[0]).toEqual({ statement_timeout: '0' });
  });
});
