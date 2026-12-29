import { defineConfig } from 'vitest/config';

/**
 * Testes puros, fixtures/PGlite e transporte TCP exclusivamente em loopback.
 * Postgres/entrypoint reais exigem opt-in explícito e recursos descartáveis
 * com posse/ambiente conferidos nas próprias fixtures. Nunca usar produção.
 */
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
