import { afterEach, expect, it, vi } from 'vitest';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { createApp } from '../app';
import { Runtime } from '../runtime/lifecycle';
import { sendDbError } from './dbError';

vi.mock('../env', () => ({ env: { nodeEnv: 'test', corsOrigin: '*' }, hasAsaas: false, hasDatabase: false }));
const apps: FastifyInstance[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); });
async function request(error: unknown) {
  const runtime = new Runtime({ validate() {}, acquire: async () => ({ release() {} }),
    migrate: async () => {}, startJobs() {}, probe: async () => true });
  const logs: string[] = [];
  const handler = vi.fn(async (_req: FastifyRequest, reply: FastifyReply) => sendDbError(error, reply));
  const app = createApp(runtime, { logStream: { write: (line) => { logs.push(line); } },
    routes: async (domain) => { domain.post('/save', handler); } });
  apps.push(app);
  await runtime.start();
  const response = await app.inject({ method: 'POST', url: '/save', headers: { 'x-request-id': 'helper-regression' } });
  return { response, handler, logs };
}

it.each([
  ['ECONNRESET', 503, 'service-unavailable'],
  ['ETIMEDOUT', 504, 'dependency-timeout'],
  ['42P01', 500, 'internal-error'],
] as const)('delegates %s to the B2 error handler without raw DB data', async (code, status, error) => {
  const { response, handler, logs } = await request(Object.assign(new Error('fixture-secret SQL'), {
    code, detail: 'fixture-secret-detail', client: { password: 'fixture-secret-client' },
  }));
  expect(response.statusCode).toBe(status);
  expect(response.json()).toMatchObject({ error, requestId: 'helper-regression' });
  expect(response.body).not.toContain('fixture-secret');
  expect(logs.join('')).not.toContain('fixture-secret');
  expect(handler).toHaveBeenCalledTimes(1);
});

it.each(['P0001', undefined])('preserves a known RPC/validation message (%s)', async (code) => {
  const { response } = await request(Object.assign(new Error('Sem permissão para mover este projeto.'), { code }));
  expect(response.statusCode).toBe(400);
  expect(response.json()).toEqual({ error: 'Sem permissão para mover este projeto.' });
});

it('does not expose an unexpected SQL message even with P0001', async () => {
  const { response } = await request(Object.assign(new Error('fixture-secret SQL'), { code: 'P0001' }));
  expect(response.statusCode).toBe(500);
  expect(response.body).not.toContain('fixture-secret');
});

it.each([
  ['23505', 'Registro já existente.'], ['23503', 'Registro relacionado inexistente ou ainda em uso.'],
  ['23514', 'Dados inválidos.'], ['23502', 'Preencha os campos obrigatórios.'], ['22P02', 'Valor inválido.'],
])('keeps validation 400 for %s with fixed safe text', async (code, message) => {
  const { response } = await request(Object.assign(new Error('fixture-secret table/constraint'), { code }));
  expect(response.statusCode).toBe(400);
  expect(response.json()).toEqual({ error: message });
});
it.each(['cliente-inexistente', 'projeto-inexistente', 'cliente-nao-corresponde-ao-projeto',
  'Escolha uma pessoa com WhatsApp verificado.', 'Responsável inválido ou inativo.'])('preserves local validation %s', async (message) => {
  const { response } = await request(new Error(message));
  expect(response.statusCode).toBe(400);
  expect(response.json()).toEqual({ error: message });
});
