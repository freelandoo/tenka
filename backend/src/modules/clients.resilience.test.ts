import { afterEach, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createApp } from '../app';
import { Runtime } from '../runtime/lifecycle';
import { clientRoutes } from './clients';

const db = vi.hoisted(() => ({ withActor: vi.fn() }));
vi.mock('../db/pool', () => ({ withActor: db.withActor, getPool: vi.fn() }));
vi.mock('../env', () => ({ env: { nodeEnv: 'test', corsOrigin: '*' }, hasAsaas: false, hasDatabase: false }));
vi.mock('../auth/middleware', async (original) => ({ ...await original<typeof import('../auth/middleware')>(),
  // Test only: isolate route/error behavior from JWT/profile I/O.
  adminOnly: {},
}));
let app: FastifyInstance | undefined;
afterEach(async () => { await app?.close(); db.withActor.mockReset(); });

it.each([
  ['ECONNRESET', 'fixture-secret connection', 503, 'service-unavailable'],
  ['ETIMEDOUT', 'fixture-secret timeout', 504, 'dependency-timeout'],
  ['42P01', 'fixture-secret relation', 500, 'internal-error'],
  ['P0001', 'Somente administradores podem criar projetos.', 400, 'Somente administradores podem criar projetos.'],
  ['23505', 'fixture-secret constraint', 400, 'Registro já existente.'],
] as const)('real client creation caller handles %s without repeating the mutation', async (code, message, status, error) => {
  const runtime = new Runtime({ validate() {}, acquire: async () => ({ release() {} }),
    migrate: async () => {}, startJobs() {}, probe: async () => true });
  app = createApp(runtime, { logger: false, routes: clientRoutes });
  await runtime.start();
  db.withActor.mockRejectedValueOnce(Object.assign(new Error(message), { code }));
  const response = await app.inject({ method: 'POST', url: '/clients', payload: { name: 'Fictício' } });
  expect(response.statusCode).toBe(status);
  expect(response.json().error).toBe(error);
  expect(response.body).not.toContain('fixture-secret');
  expect(db.withActor).toHaveBeenCalledTimes(1);
});
