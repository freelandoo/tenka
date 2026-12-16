import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ connect: vi.fn(), query: vi.fn(), release: vi.fn() }));
vi.mock('../env', () => ({ hasAsaas: false, env: {} }));
vi.mock('../db/pool', () => ({ getPool: () => db, withActor: vi.fn() }));
vi.mock('./clientLinks/monthly', () => ({ ensureMonthlyClientLinks: vi.fn(async () => 0) }));
import { financeWorker, runFinanceWorker } from './worker';

beforeEach(() => {
  vi.useFakeTimers();
  db.query.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  db.release.mockReset();
  db.connect.mockReset().mockResolvedValue({ query: db.query, release: db.release });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(async () => {
  financeWorker.stop();
  await vi.runOnlyPendingTimersAsync();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('finance worker background entries', () => {
  it.each(['start', 'timer', 'kick'] as const)('captures %s rejection and recovers on the next tick', async (entry) => {
    if (entry === 'timer') {
      financeWorker.start();
      await vi.advanceTimersByTimeAsync(0);
      db.connect.mockClear();
      db.release.mockClear();
      db.query.mockClear();
    }
    db.connect.mockRejectedValueOnce(Object.assign(new Error('fixture-secret'), { code: 'ECONNREFUSED' }));
    if (entry === 'start') financeWorker.start();
    if (entry === 'kick') financeWorker.kick();
    await vi.advanceTimersByTimeAsync(entry === 'timer' ? 10_000 : 0);
    expect(console.error).toHaveBeenCalledWith(expect.objectContaining({
      event: 'finance.worker.tick_failed', source: entry, code: 'ECONNREFUSED', errorId: expect.any(String),
    }));
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('fixture-secret');
    expect(db.connect).toHaveBeenCalledTimes(1);
    expect(db.query).not.toHaveBeenCalled();
    // No immediate retry. A later existing schedule/kick may run after finally unlocks.
    if (entry === 'kick') financeWorker.kick();
    await vi.advanceTimersByTimeAsync(entry === 'kick' ? 0 : 10_000);
    expect(db.connect).toHaveBeenCalledTimes(2);
    expect(db.release).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('keeps a single in-flight pass across start, timer and kick', async () => {
    let reject!: (error: Error) => void;
    db.connect.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
    financeWorker.start();
    financeWorker.start();
    financeWorker.kick();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(db.connect).toHaveBeenCalledTimes(1);
    reject(new Error('offline'));
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(db.connect).toHaveBeenCalledTimes(2);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it('still rejects explicit awaited runs and releases its running guard', async () => {
    const failure = new Error('offline');
    db.connect.mockRejectedValueOnce(failure);
    await expect(runFinanceWorker()).rejects.toBe(failure);
    await expect(runFinanceWorker()).resolves.toBeUndefined();
    expect(db.connect).toHaveBeenCalledTimes(2);
  });

  it('rolls back and releases an acquired claim client on failure, then allows a later tick', async () => {
    db.query.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'ECONNRESET' }));
    financeWorker.kick();
    await vi.advanceTimersByTimeAsync(0);
    expect(db.query.mock.calls.map(([sql]) => sql)).toEqual(['begin', 'rollback']);
    expect(db.release).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalledTimes(1);
    financeWorker.kick();
    await vi.advanceTimersByTimeAsync(0);
    expect(db.connect).toHaveBeenCalledTimes(2);
    expect(db.release).toHaveBeenCalledTimes(2);
  });
});
