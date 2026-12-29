import { Client, type ClientConfig } from 'pg';
import { env, hasDatabase } from '../env';
import { Socket } from 'node:net';

export const PROBE_BUDGET_MS = 1_800;

/** One dedicated, disposable connection. Never queues behind the domain pool.
 * Native connection/query timers reject the operation; the deadline also closes
 * the transport itself. No Promise.race, retained pool slot or abandoned query.
 */
export async function probeDb(): Promise<boolean> {
  if (!hasDatabase) return false;
  // Public pg stream factory gives this probe ownership of the underlying
  // socket, including a TLS upgrade. A peer can stall even graceful close.
  const socket = new Socket();
  const client = new Client({
    stream: () => socket,
    connectionString: env.databaseUrl,
    ssl: env.nodeEnv === 'production' && !env.databaseUrl.includes('localhost')
      ? { rejectUnauthorized: env.databaseSslRejectUnauthorized } : undefined,
    connectionTimeoutMillis: 900,
    statement_timeout: 700,
    query_timeout: 800,
    application_name: 'tenka-readiness',
  } satisfies ClientConfig);
  let failed = false;
  let healthy = false;
  client.on('error', () => { failed = true; });
  let closing: Promise<void> | undefined;
  const close = () => closing ??= client.end().catch(() => { failed = true; });
  const deadline = setTimeout(() => {
    failed = true;
    socket.destroy();
    void close();
  }, PROBE_BUDGET_MS);
  try {
    await client.connect();
    await client.query('select 1');
    healthy = !failed;
  } catch {
    failed = true;
  } finally {
    await close();
    clearTimeout(deadline);
    socket.destroy();
  }
  return healthy && !failed;
}
