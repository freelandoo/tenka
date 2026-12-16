import { afterEach, describe, expect, it, vi } from 'vitest';
import { Runtime } from './lifecycle';

function fixture() {
  const client = { release: vi.fn() };
  const deps = {
    validate: vi.fn(), acquire: vi.fn(async () => client), migrate: vi.fn(async () => {}),
    startJobs: vi.fn(), probe: vi.fn(async () => true), random: () => 1,
    now: () => Date.now(),
    sleep: (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, ms);
      signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')); }, { once: true });
    }),
  };
  return { client, deps, runtime: new Runtime(deps) };
}
afterEach(() => vi.useRealTimers());

describe('startup and readiness lifecycle', () => {
  it('waits on transient acquisition, executes migration once, starts jobs once', async () => {
    vi.useFakeTimers();
    const { client, deps, runtime } = fixture();
    deps.acquire.mockRejectedValueOnce(Object.assign(new Error('private'), { code: 'ECONNREFUSED' }));
    let finish!: () => void;
    deps.migrate.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const boot = runtime.start();
    expect(runtime.start()).toBe(boot);
    await vi.advanceTimersByTimeAsync(249);
    expect(deps.acquire).toHaveBeenCalledTimes(1);
    expect(await runtime.ready()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(deps.migrate).toHaveBeenCalledTimes(1);
    expect(deps.startJobs).not.toHaveBeenCalled();
    expect(await runtime.ready()).toBe(false);
    finish();
    await boot;
    await runtime.start();
    expect(deps.startJobs).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(await runtime.ready()).toBe(true);
  });

  it.each(['28P01', '28000', '3D000', 'ENOTFOUND', 'RUNTIME_CONFIG'])(
    'fails permanent acquisition/config %s without retry', async (code) => {
      const { deps, runtime } = fixture();
      const error = Object.assign(new Error('fixture-secret'), { code });
      if (code === 'RUNTIME_CONFIG') deps.validate.mockImplementationOnce(() => { throw error; });
      else deps.acquire.mockRejectedValueOnce(error);
      await expect(runtime.start()).rejects.toBe(error);
      expect(deps.acquire.mock.calls.length).toBe(code === 'RUNTIME_CONFIG' ? 0 : 1);
      expect(deps.migrate).not.toHaveBeenCalled();
      expect(deps.startJobs).not.toHaveBeenCalled();
      expect(runtime.state).toBe('failed');
    },
  );

  it.each(['42601', 'ECONNRESET'])('never replays a migration that failed with %s', async (code) => {
    const { client, deps, runtime } = fixture();
    deps.migrate.mockRejectedValueOnce(Object.assign(new Error('private SQL'), { code }));
    await expect(runtime.start()).rejects.toHaveProperty('code', code);
    expect(deps.acquire).toHaveBeenCalledTimes(1);
    expect(deps.migrate).toHaveBeenCalledTimes(1);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(deps.startJobs).not.toHaveBeenCalled();
  });

  it.each([false, true])('retries aggregate connection acquisition only when all members are transient (permanent=%s)', async (permanent) => {
    vi.useFakeTimers();
    const { deps, runtime } = fixture();
    const coded = (code: string) => Object.assign(new Error('fixture-secret'), { code });
    const error = new AggregateError([coded('ECONNREFUSED'), coded(permanent ? '28P01' : 'ETIMEDOUT')]);
    deps.acquire.mockRejectedValueOnce(error);
    const boot = runtime.start();
    if (permanent) {
      await expect(boot).rejects.toBe(error);
      expect(deps.acquire).toHaveBeenCalledTimes(1);
      expect(deps.migrate).not.toHaveBeenCalled();
    } else {
      await vi.advanceTimersByTimeAsync(250);
      await boot;
      expect(deps.acquire).toHaveBeenCalledTimes(2);
      expect(deps.migrate).toHaveBeenCalledTimes(1);
      expect(deps.startJobs).toHaveBeenCalledTimes(1);
    }
  });

  it('ends acquisition retries inside the 90 s budget including 5 s attempts', async () => {
    vi.useFakeTimers();
    const { deps, runtime } = fixture();
    deps.acquire.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5_000));
      throw Object.assign(new Error('private'), { code: 'ETIMEDOUT' });
    });
    const start = Date.now();
    const verdict = expect(runtime.start()).rejects.toHaveProperty('code', 'STARTUP_TIMEOUT');
    await vi.advanceTimersByTimeAsync(90_000);
    await verdict;
    expect(Date.now() - start).toBe(90_000);
    expect(deps.acquire.mock.calls.length).toBeGreaterThan(2);
    expect(deps.acquire.mock.calls.length).toBeLessThan(14);
    expect(deps.migrate).not.toHaveBeenCalled();
  });

  it('deduplicates probes, caches at most 2 s and recovers without restarting jobs', async () => {
    vi.useFakeTimers();
    const { deps, runtime } = fixture();
    await runtime.start();
    let resolve!: (value: boolean) => void;
    deps.probe.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const responses = [runtime.ready(), runtime.ready(), runtime.ready()];
    expect(deps.probe).toHaveBeenCalledTimes(1);
    resolve(false);
    expect(await Promise.all(responses)).toEqual([false, false, false]);
    expect(runtime.state).toBe('degraded');
    await vi.advanceTimersByTimeAsync(1_999);
    expect(await runtime.ready()).toBe(false);
    expect(deps.probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await runtime.ready()).toBe(true);
    expect(runtime.state).toBe('ready');
    expect(deps.probe).toHaveBeenCalledTimes(2);
    expect(deps.startJobs).toHaveBeenCalledTimes(1);
  });

  it('does not reopen readiness when an in-flight probe completes after drain', async () => {
    const { deps, runtime } = fixture();
    await runtime.start();
    let finish!: (value: boolean) => void;
    deps.probe.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const probe = runtime.ready();
    runtime.drain();
    finish(true);
    expect(await probe).toBe(false);
    expect(await runtime.ready()).toBe(false);
    expect(runtime.state).toBe('draining');
  });

  it('cancels startup backoff at drain without beginning another acquisition', async () => {
    vi.useFakeTimers();
    const { deps, runtime } = fixture();
    deps.acquire.mockRejectedValueOnce(Object.assign(new Error('offline'), { code: 'ECONNREFUSED' }));
    const boot = runtime.start();
    await vi.advanceTimersByTimeAsync(1);
    runtime.drain();
    await boot;
    expect(deps.acquire).toHaveBeenCalledTimes(1);
    expect(deps.startJobs).not.toHaveBeenCalled();
    expect(runtime.state).toBe('draining');
  });
});
