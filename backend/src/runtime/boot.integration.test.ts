import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { cpSync, existsSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

// Explicit opt-in; creates and owns every resource. No DATABASE_URL/.env input.
const enabled = process.env.TENKA_RESILIENCE_B2 === '1';
const label = `tenka.resilience.b2=${randomUUID()}`;
const backend = resolve('.');
let container = '';
let scratch = '';
let databasePort = 0;
const children: ChildProcess[] = [];

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 30_000, windowsHide: true }).trim();
async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as { port: number };
  await new Promise<void>((done) => server.close(() => done()));
  return port;
}
async function until(check: () => Promise<boolean>, budget = 15_000): Promise<void> {
  const deadline = performance.now() + budget;
  while (performance.now() < deadline) {
    if (await check().catch(() => false)) return;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error('Disposable runtime condition did not complete in budget');
}
function ownContainer(): void {
  const actual = docker('inspect', '--format', '{{json .Config.Labels}}', container);
  const [key, value] = label.split('=');
  if (JSON.parse(actual)[key!] !== value) throw new Error('Refusing to mutate container without matching owner label');
}
async function launch(cwd: string, databaseUser = 'postgres') {
  const port = await freePort();
  const output: string[] = [];
  const child = spawn(process.execPath, [join(backend, 'dist/index.js')], {
    cwd, windowsHide: true,
    env: {
      PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP,
      NODE_ENV: 'test', PORT: String(port), CORS_ORIGIN: '*',
      JWT_SECRET: 'disposable-runtime-test-secret', RUN_MIGRATIONS_ON_BOOT: 'true',
      DATABASE_URL: `postgres://${databaseUser}@127.0.0.1:${databasePort}/tenka_resilience_b2_test`,
    }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
  child.stdout!.on('data', (chunk) => output.push(String(chunk)));
  child.stderr!.on('data', (chunk) => output.push(String(chunk)));
  const exit = new Promise<number | null>((done) => child.once('exit', (code) => done(code)));
  return { child, output, exit, url: `http://127.0.0.1:${port}` };
}
async function status(url: string, path: string): Promise<number> {
  const response = await fetch(url + path, { signal: AbortSignal.timeout(2_500) });
  await response.text();
  return response.status;
}

describe.skipIf(!enabled)('B2 compiled entrypoint with disposable Postgres', () => {
  beforeAll(async () => {
    if (!existsSync(join(backend, 'dist/index.js'))) throw new Error('Build backend before opt-in integration');
    scratch = mkdtempSync(join(tmpdir(), 'tenka-resilience-b2-'));
    cpSync(join(backend, 'migrations'), join(scratch, 'migrations'), { recursive: true });
    writeFileSync(join(scratch, 'migrations/9999_resilience_gate.sql'), 'select pg_sleep(1.5);');
    databasePort = await freePort();
    container = docker('create', '--label', label, '--publish', `127.0.0.1:${databasePort}:5432`,
      '--env', 'POSTGRES_HOST_AUTH_METHOD=trust', '--env', 'POSTGRES_DB=tenka_resilience_b2_test',
      'postgres:18.6-alpine');
    ownContainer();
  }, 30_000);

  afterAll(async () => {
    for (const child of children) if (child.exitCode === null && !child.killed) child.kill();
    if (container) { ownContainer(); docker('rm', '--force', container); }
    if (scratch && dirname(scratch) === resolve(tmpdir()) && scratch.startsWith(join(tmpdir(), 'tenka-resilience-b2-'))) {
      rmSync(scratch, { recursive: true, force: true });
    }
  }, 30_000);

  it('serves liveness before DB/schema, gates webhooks/auth and recovers on the same PID after restart', async () => {
    const api = await launch(scratch);
    await until(async () => await status(api.url, '/health') === 200);
    expect(await status(api.url, '/ready')).toBe(503);
    const blocked = await fetch(api.url + '/auth/login', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    expect(blocked.status).toBe(503);
    await blocked.text();
    const webhook = await fetch(api.url + '/webhooks/mercadopago', { method: 'POST', body: '{}', headers: { 'Content-Type': 'application/json' } });
    expect(webhook.status).toBe(503);
    await webhook.text();
    ownContainer(); docker('start', container);
    // Slow fixture migration guarantees a visible startup interval after connect.
    await until(async () => api.output.join('').includes('[migrate] aplicada:'));
    expect(await status(api.url, '/ready')).toBe(503);
    await until(async () => await status(api.url, '/ready') === 200, 30_000);
    const pid = api.child.pid;
    const ready = await fetch(api.url + '/ready');
    expect(await ready.json()).toMatchObject({ status: 'ready', state: 'ready', db: true });
    ownContainer(); docker('stop', '--time', '1', container);
    await until(async () => await status(api.url, '/ready') === 503);
    expect(await status(api.url, '/health')).toBe(200);
    expect(await status(api.url, '/auth/me')).toBe(503);
    ownContainer(); docker('start', container);
    await until(async () => await status(api.url, '/ready') === 200);
    expect(api.child.pid).toBe(pid);
    expect(api.child.exitCode).toBeNull();
    expect(api.output.join('')).not.toContain('disposable-runtime-test-secret');
    api.child.kill();
    await api.exit;
  }, 60_000);

  it('exits nonzero on invalid SQL without replay and logs no SQL text', async () => {
    const bad = join(scratch, 'invalid-sql');
    mkdirSync(join(bad, 'migrations'), { recursive: true });
    writeFileSync(join(bad, 'migrations/9998_bad.sql'), 'select fixture_secret_sql_marker from;');
    const api = await launch(bad);
    await until(async () => api.child.exitCode !== null);
    expect(await api.exit).toBe(1);
    const output = api.output.join('');
    expect(output).toContain('runtime.start.failed');
    expect(output).toContain('42601');
    expect(output).not.toContain('fixture_secret_sql_marker');
    expect(output.match(/runtime.start.failed/g)).toHaveLength(1);
  }, 20_000);

  it('does not retry permanent authentication/role rejection', async () => {
    const api = await launch(scratch, 'fixture_secret_missing_role');
    await until(async () => api.child.exitCode !== null);
    expect(await api.exit).toBe(1);
    const output = api.output.join('');
    expect(output).toContain('28000');
    expect(output).not.toContain('fixture_secret_missing_role');
    expect(output.match(/runtime.start.failed/g)).toHaveLength(1);
  }, 20_000);
});
