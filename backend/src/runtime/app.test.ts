import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv from 'ajv/dist/2020';
import { createApp } from '../app';
import { Runtime } from './lifecycle';

vi.mock('../env', () => ({ env: { nodeEnv: 'test', corsOrigin: '*' }, hasAsaas: false, hasDatabase: false }));

const schema = JSON.parse(readFileSync(resolve('../docs/contracts/resilience-v1.schema.json'), 'utf8'));
const ajv = new Ajv({ strict: false });
ajv.addFormat('date-time', (value: string) => Number.isFinite(Date.parse(value)));
const readinessSchema = ajv.compile(schema.$defs.Readiness);
const errorSchema = ajv.compile(schema.$defs.InfrastructureError);
const apps: FastifyInstance[] = [];
afterEach(async () => { for (const app of apps.splice(0)) await app.close(); vi.restoreAllMocks(); });
function fixture(routes?: Parameters<typeof createApp>[1]) {
  const deps = {
    validate: vi.fn(), acquire: vi.fn(async () => ({ release: vi.fn() })),
    migrate: vi.fn(async () => {}), startJobs: vi.fn(), probe: vi.fn(async () => true),
  };
  const runtime = new Runtime(deps);
  const app = createApp(runtime, { logger: false, ...routes });
  apps.push(app);
  return { app, deps, runtime };
}

describe('Fastify composition and resilience contract', () => {
  it('composes every real domain route without initialization and blocks all before schema', async () => {
    const { app, deps } = fixture();
    const routes: Array<{ method: string; url: string }> = [];
    app.addHook('onRoute', (route) => {
      for (const method of [route.method].flat()) {
        if (!['HEAD', 'OPTIONS'].includes(method)) routes.push({ method, url: route.url });
      }
    });
    await app.ready();
    expect(deps.acquire).not.toHaveBeenCalled();
    expect(deps.migrate).not.toHaveBeenCalled();
    expect(deps.startJobs).not.toHaveBeenCalled();
    expect(app.server.listening).toBe(false);
    expect(routes.length).toBeGreaterThan(100);
    for (const route of routes) {
      const url = route.url.replace(/:[^/]+/g, 'fixture').replace('*', 'fixture');
      const response = await app.inject({ method: route.method as 'GET', url });
      expect(response.statusCode, `${route.method} ${url}`).toBe(503);
      expect(errorSchema(response.json())).toBe(true);
    }
    expect(deps.probe).not.toHaveBeenCalled();
  });

  it('keeps liveness independent and readiness closed while migrations are pending', async () => {
    const { app, deps, runtime } = fixture();
    let finish!: () => void;
    deps.migrate.mockImplementationOnce(() => new Promise<void>((done) => { finish = done; }));
    const boot = runtime.start();
    await vi.waitFor(() => expect(deps.migrate).toHaveBeenCalledTimes(1));
    const live = await app.inject('/health');
    expect(live.statusCode).toBe(200);
    expect(live.json()).toMatchObject({ status: 'ok', service: 'tenka-backend', db: false });
    expect(live.headers['cache-control']).toBe('no-store');
    const ready = await app.inject('/ready');
    expect(ready.statusCode).toBe(503);
    expect(ready.json().state).toBe('starting');
    expect(readinessSchema(ready.json())).toBe(true);
    expect(deps.probe).not.toHaveBeenCalled();
    expect((await app.inject({ method: 'POST', url: '/auth/login', payload: {} })).statusCode).toBe(503);
    finish();
    await boot;
    const recovered = await app.inject('/ready');
    expect(recovered.statusCode).toBe(200);
    expect(readinessSchema(recovered.json())).toBe(true);
    expect((await app.inject({ method: 'POST', url: '/auth/login', payload: {} })).json()).toEqual({ error: 'invalid-body' });
    runtime.drain();
    const drained = await app.inject('/ready');
    expect(drained.statusCode).toBe(503);
    expect(drained.json().state).toBe('draining');
    expect(readinessSchema(drained.json())).toBe(true);
  });

  it.each(['valid-request_12:abc', 'invalid id', 'x'.repeat(129)])('validates requestId and exposes correlation/retry headers (%s)', async (requestId) => {
    const { app } = fixture();
    const response = await app.inject({ method: 'POST', url: '/auth/login', headers: { origin: 'https://example.test', 'x-request-id': requestId }, payload: {} });
    const echoed = response.headers['x-request-id'];
    expect(echoed).toMatch(/^[A-Za-z0-9._:-]{1,128}$/);
    expect(echoed === requestId).toBe(requestId === 'valid-request_12:abc');
    expect(response.json().requestId).toBe(echoed);
    expect(response.headers['retry-after']).toBe('5');
    expect(response.headers['access-control-expose-headers']).toContain('X-Request-Id');
    expect(response.headers['access-control-expose-headers']).toContain('Retry-After');
    expect(errorSchema(response.json())).toBe(true);
  });

  it.each([
    ['ECONNRESET', 503, 'service-unavailable', true],
    ['ETIMEDOUT', 504, 'dependency-timeout', true],
    ['42601', 500, 'internal-error', false],
  ] as const)('maps thrown %s safely without retry or uncertain classification', async (code, status, error, retryable) => {
    const handler = vi.fn(async () => { throw Object.assign(new Error('fixture-secret SQL token'), { code, client: { password: 'fixture-secret' } }); });
    const { app, runtime } = fixture({ routes: async (domain) => { domain.post('/failure', handler); } });
    await runtime.start();
    const response = await app.inject({ method: 'POST', url: '/failure' });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ error, retryable, requestId: response.headers['x-request-id'] });
    expect(errorSchema(response.json())).toBe(true);
    expect(response.body).not.toMatch(/fixture-secret|SQL|password|client/);
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403, 409])('preserves handled domain status %s and legacy body', async (status) => {
    const { app, runtime } = fixture({ routes: async (domain) => {
      domain.get('/business', async (_req, reply) => reply.code(status).send({ error: 'existing-domain-code' }));
    } });
    await runtime.start();
    const response = await app.inject('/business');
    expect(response.statusCode).toBe(status);
    expect(response.json()).toEqual({ error: 'existing-domain-code' });
  });

  it('sanitizes automatic request/error logs including SSE query tokens and raw pg fields', async () => {
    const logs: string[] = [];
    const { deps, runtime } = fixture();
    const app = createApp(runtime, {
      logStream: { write: (line) => { logs.push(line); } },
      routes: async (domain) => {
        domain.get('/events', async () => {
          throw Object.assign(new Error('fixture-secret-sql'), { code: 'ECONNRESET',
            client: { password: 'fixture-secret-client' }, detail: 'fixture-secret-detail' });
        });
      },
    });
    apps.push(app);
    await runtime.start();
    const response = await app.inject({ url: '/events?token=fixture-secret-query',
      headers: { authorization: 'Bearer fixture-secret-header' } });
    expect(response.statusCode).toBe(503);
    expect(deps.probe).toHaveBeenCalledTimes(1);
    expect(logs.join('')).not.toContain('fixture-secret');
    expect(logs.join('')).toContain('ECONNRESET');
    expect(logs.join('')).toContain(response.headers['x-request-id']);
  });
});
