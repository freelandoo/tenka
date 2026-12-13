import { createServer, type Socket } from 'node:net';
import { expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({ url: '' }));
vi.mock('../env', () => ({ hasDatabase: true,
  env: { get databaseUrl() { return fixture.url; }, nodeEnv: 'test' },
}));
import { probeDb } from './probe';

it.each(['handshake', 'query', 'close'] as const)('closes a real pg socket when the %s stalls', async (mode) => {
  const sockets = new Set<Socket>();
  let queries = 0;
  const server = createServer({ allowHalfOpen: mode === 'close' }, (socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    let started = false;
    socket.on('data', (data) => {
      if (mode === 'handshake') return;
      if (!started) {
        started = true;
        // AuthenticationOk + ReadyForQuery, then deliberately no query reply.
        socket.write(Buffer.from([82, 0, 0, 0, 8, 0, 0, 0, 0, 90, 0, 0, 0, 5, 73]));
      } else if (data[0] === 81) {
        queries += 1;
        if (mode === 'close') {
          // Query succeeds; peer then refuses to complete graceful shutdown.
          socket.write(Buffer.from([67, 0, 0, 0, 13, 83, 69, 76, 69, 67, 84, 32, 49, 0, 90, 0, 0, 0, 5, 73]));
        }
      }
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address() as { port: number };
  fixture.url = `postgres://fixture@127.0.0.1:${address.port}/test`;
  // Fixture fails closed after 2.5 s even if product cleanup is broken.
  const cleanup = setTimeout(() => { for (const socket of sockets) socket.destroy(); }, 2_500);
  try {
    const start = performance.now();
    expect(await probeDb()).toBe(false);
    expect(performance.now() - start).toBeLessThan(2_000);
    if (mode !== 'close') await vi.waitFor(() => expect(sockets.size).toBe(0));
    expect(queries).toBe(mode === 'handshake' ? 0 : 1);
  } finally {
    clearTimeout(cleanup);
    for (const socket of sockets) socket.destroy();
    await new Promise<void>((done) => server.close(() => done()));
  }
}, 5_000);
