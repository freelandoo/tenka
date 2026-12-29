import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

it.each([
  { DATABASE_URL: '', PORT: '8080', JWT_SECRET: 'fixture-secret' },
  { DATABASE_URL: 'https://fixture-secret@localhost/db', PORT: '8080', JWT_SECRET: 'fixture-secret' },
  { DATABASE_URL: 'postgres://fixture-secret@localhost/db', PORT: 'NaN', JWT_SECRET: 'fixture-secret' },
  { DATABASE_URL: 'postgres://fixture-secret@localhost/db', PORT: '8080', JWT_SECRET: ' ' },
  { DATABASE_URL: 'postgres://fixture-secret@localhost/db', PORT: '8080', JWT_SECRET: 'dev-insecure-jwt-secret-change-me' },
])('rejects permanent invalid config safely (%#)', async (values) => {
  vi.stubEnv('NODE_ENV', 'production');
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
  const { assertRuntimeEnv } = await import('../env');
  expect(assertRuntimeEnv).toThrow('Configuração essencial inválida.');
});

it('accepts explicit valid config and existing migration opt-out', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('DATABASE_URL', 'postgres://fixture@localhost/test');
  vi.stubEnv('JWT_SECRET', 'fixture-secret');
  vi.stubEnv('PORT', '8080');
  vi.stubEnv('RUN_MIGRATIONS_ON_BOOT', 'false');
  const { assertRuntimeEnv, env } = await import('../env');
  expect(assertRuntimeEnv).not.toThrow();
  expect(env.runMigrationsOnBoot).toBe(false);
});
