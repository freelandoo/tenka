import Fastify, { type FastifyPluginAsync } from 'fastify';
import cors from '@fastify/cors';
import { randomUUID } from 'node:crypto';
import { env } from './env';
import { corsOrigin } from './cors';
import { domainRoutes } from './domainRoutes';
import { infrastructureFailure, safeError } from './runtime/errors';
import type { Runtime } from './runtime/lifecycle';

const unavailable = {
  error: 'service-unavailable', message: 'Serviço temporariamente indisponível. Tente novamente em instantes.',
  retryable: true, retryAfterSeconds: 5,
};

/** Fastify construction only. Calling this never connects DB/listens/starts jobs. */
export function createApp(runtime: Pick<Runtime, 'ready' | 'state' | 'lastDb'>, options: {
  logger?: false; logStream?: { write(message: string): void }; routes?: FastifyPluginAsync;
} = {}) {
  const app = Fastify({
    logger: options.logger ?? {
      level: env.nodeEnv === 'production' ? 'info' : 'debug',
      stream: options.logStream,
      serializers: {
        // Fastify defaults log URL (including SSE tokens) and raw Error fields.
        req: (req) => ({ method: req.method, id: req.id }),
        res: (res) => ({ statusCode: res.statusCode }),
        err: (error) => ({ type: 'Error', message: 'Runtime failure', stack: '', ...safeError(error) }),
        error: safeError,
      },
      redact: ['headers', 'body', 'payload', 'token', 'refreshToken', 'accessToken',
        'connectionString', 'password', 'message', '*.headers', '*.body', '*.payload'],
    },
    requestIdHeader: false,
    genReqId: (req) => {
      const value = req.headers['x-request-id'];
      return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value : randomUUID();
    },
  });

  app.addHook('onRequest', async (request, reply) => { reply.header('X-Request-Id', request.id); });
  app.register(cors, {
    origin: corsOrigin(env.corsOrigin), credentials: true,
    exposedHeaders: ['X-Request-Id', 'Retry-After'],
  });
  app.setErrorHandler((error, request, reply) => {
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500) {
      return reply.code(error.statusCode).send({ error: error.code ?? 'invalid-request', message: 'Solicitação inválida.' });
    }
    const failure = infrastructureFailure(error);
    request.log.error({ event: 'http.request.failed', requestId: request.id, ...safeError(error) });
    if (failure.retryable) reply.header('Retry-After', '5');
    const { status, ...body } = failure;
    return reply.code(status).send({ ...body, requestId: request.id, ...(failure.retryable ? { retryAfterSeconds: 5 } : {}) });
  });

  app.get('/health', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { status: 'ok', service: 'tenka-backend', db: runtime.lastDb, time: new Date().toISOString() };
  });
  app.get('/ready', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const ready = await runtime.ready();
    if (!ready) reply.header('Retry-After', '5');
    return reply.code(ready ? 200 : 503).send({
      status: ready ? 'ready' : 'not-ready', service: 'tenka-backend',
      db: runtime.lastDb, state: runtime.state, time: new Date().toISOString(),
    });
  });
  app.get('/', async () => ({
    name: 'tenka-backend',
    message: 'API do TENKA — esqueleto (fase F1). Rotas de domínio chegam nas próximas fases.',
  }));

  // Encapsulation gates every domain plugin including auth/webhooks/SSE before
  // parsing bodies or running auth/business hooks. No URL prefix allowlist.
  app.register(async (domain) => {
    domain.addHook('onRequest', async (request, reply) => {
      if (!await runtime.ready()) {
        return reply.code(503).header('Retry-After', '5').send({ ...unavailable, requestId: request.id });
      }
    });
    await domain.register(options.routes ?? domainRoutes);
  });
  return app;
}
