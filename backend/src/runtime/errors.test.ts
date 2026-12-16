import { expect, it } from 'vitest';
import { infrastructureFailure, isTransientConnectionError, safeError } from './errors';
import { createServer, Socket } from 'node:net';

const coded = (code: string) => Object.assign(new Error('fixture-secret'), { code });
it('recognizes a code-less Node AggregateError of connection refusals', () => {
  const error = new AggregateError([coded('ECONNREFUSED'), coded('ECONNREFUSED')], 'fixture-secret-hosts');
  expect(isTransientConnectionError(error)).toBe(true);
  expect(infrastructureFailure(error)).toMatchObject({ status: 503, error: 'service-unavailable' });
  expect(safeError(error)).toEqual({ code: 'ECONNREFUSED' });
});
it('classifies an aggregate timeout as 504 without serializing its members', () => {
  const error = new AggregateError([coded('ETIMEDOUT'), coded('ECONNREFUSED')]);
  expect(isTransientConnectionError(error)).toBe(true);
  expect(infrastructureFailure(error)).toMatchObject({ status: 504, error: 'dependency-timeout' });
});
it.each(['28P01', 'RUNTIME_CONFIG', 'ENOTFOUND', '42601'])('does not retry a mixed aggregate containing permanent %s', (code) => {
  const error = Object.assign(new AggregateError([coded('ECONNREFUSED'), coded(code)]), { code: 'ECONNREFUSED' });
  expect(isTransientConnectionError(error)).toBe(false);
  expect(infrastructureFailure(error)).toMatchObject({ status: 500, retryable: false });
});
it('refuses empty, cyclic, oversized and unrecognized aggregate members', () => {
  const cyclic = new AggregateError([]);
  cyclic.errors.push(cyclic);
  for (const error of [new AggregateError([]), cyclic,
    new AggregateError(Array.from({ length: 17 }, () => coded('ECONNRESET'))),
    new AggregateError([coded('ECONNRESET'), new Error('unknown')]),
  ]) {
    expect(isTransientConnectionError(error)).toBe(false);
    expect(safeError(error)).toEqual({ code: 'UNKNOWN' });
  }
});

it('does not override a permanent code with a transient-looking message', () => {
  const error = Object.assign(new Error('Connection terminated'), { code: '28P01' });
  expect(isTransientConnectionError(error)).toBe(false);
  const aggregate = new AggregateError([coded('28P01')], 'Query read timeout');
  expect(infrastructureFailure(aggregate)).toMatchObject({ status: 500, retryable: false });
});

it('classifies the real Node autoSelectFamily AggregateError from refused loopback addresses', async () => {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  await new Promise<void>((done) => server.close(() => done()));
  const socket = new Socket();
  try {
    const error = await new Promise<Error>((done) => {
      socket.once('error', done);
      socket.connect({ port, host: 'fixture.test', autoSelectFamily: true,
        lookup: (_host, _options, callback) => callback(null, [
          { address: '::1', family: 6 }, { address: '127.0.0.1', family: 4 },
        ]),
      });
    });
    expect(error).toBeInstanceOf(AggregateError);
    expect(isTransientConnectionError(error)).toBe(true);
    expect(infrastructureFailure(error)).toMatchObject({ status: 503 });
    expect(safeError(error)).toEqual({ code: 'ECONNREFUSED' });
  } finally { socket.destroy(); }
});
