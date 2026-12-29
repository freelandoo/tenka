import { afterEach, expect, it, vi } from 'vitest';
import { reportFailure } from './reportFailure';

afterEach(() => vi.restoreAllMocks());

it.each([new Error('fixture-secret'), { code: 'fixture-secret', client: 'private' }, null, 'private'])(
  'does not serialize untrusted error values (%#)', (error) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    reportFailure('db.pool.idle_error', error);
    expect(log).toHaveBeenCalledWith({
      level: 'error', event: 'db.pool.idle_error', code: 'UNKNOWN',
      errorId: expect.stringMatching(/^[a-f0-9-]{36}$/),
    });
  },
);
