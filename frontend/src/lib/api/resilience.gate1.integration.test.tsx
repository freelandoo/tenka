import { afterEach, describe, expect, it, vi } from 'vitest';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { apiRequest, loadTokens, onUnauthorized, saveTokens, API_BASE_URL } from './client';
import { AuthProvider } from '../../features/auth/AuthContext';
import { RequireAdmin } from '../../features/auth/guards';
import { ConnectionStatus } from '../../components/connectivity/ConnectionStatus';

// Explicit opt-in. This test creates and destroys only its own labelled Postgres.
// No production environment, credential, provider or existing container is used.
const gate2 = process.env.TENKA_RESILIENCE_GATE2 === '1';
const gate2Baseline = process.env.TENKA_RESILIENCE_GATE2_BASELINE === '1';
const enabled = process.env.TENKA_RESILIENCE_GATE1 === '1' || gate2;
const legacyBackend = process.env.TENKA_RESILIENCE_GATE1_LEGACY === '1';
const label = 'tenka.task=resilience-gate1';
let api: ChildProcess | undefined;
let container: string | undefined;
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 20_000 }).trim();

async function until(check: () => boolean | Promise<boolean>, timeout = 20_000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await check()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('Disposable Gate 1 fixture did not become ready within its budget.');
}

afterEach(async () => {
  cleanup();
  localStorage.clear(); sessionStorage.clear();
  if (api && api.exitCode === null) {
    const ended = once(api, 'exit');
    api.kill();
    await ended;
  }
  api = undefined;
  if (container) {
    const owned = docker('inspect', '--format', '{{index .Config.Labels "tenka.task"}}', container);
    if (owned !== 'resilience-gate1') throw new Error('Refusing to remove a container not owned by this test.');
    docker('rm', '-f', container);
    container = undefined;
  }
});

describe.skipIf(!enabled)('API + React session + Postgres restart (Gate 1/2)', () => {
  it('keeps the process and credentials, blocks unverified UI, then recovers the same route', async () => {
    const target = new URL(API_BASE_URL);
    if (target.protocol !== 'http:' || target.hostname !== '127.0.0.1' || !target.port || target.pathname !== '/') {
      throw new Error('Gate 1 requires an explicitly selected loopback HTTP port.');
    }
    const backend = resolve(process.cwd(), '../backend');
    if (existsSync(resolve(backend, '.env'))) throw new Error('Gate 1 refuses a backend checkout with a .env file.');
    if (!existsSync(resolve(backend, 'dist/index.js'))) throw new Error('Build backend before running Gate 1.');
    const reservation = createServer();
    await new Promise<void>(resolve => reservation.listen(0, '127.0.0.1', resolve));
    const databasePort = (reservation.address() as { port: number }).port;
    await new Promise<void>((resolve, reject) => reservation.close(error => error ? reject(error) : resolve()));
    container = `tenka-gate1-${randomUUID()}`;
    docker('run', '-d', '--name', container, '--label', label,
      '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', '-e', 'POSTGRES_DB=tenka_resilience_gate1_test',
      '-p', `127.0.0.1:${databasePort}:5432`, 'postgres:18.6-alpine');
    const port = docker('port', container, '5432/tcp').match(/^127\.0\.0\.1:(\d+)$/)?.[1];
    if (!port) throw new Error('Disposable Postgres must bind only to loopback.');
    await until(() => {
      try { docker('exec', container!, 'pg_isready', '-U', 'postgres'); return true; } catch { return false; }
    });
    // Allowlist the subprocess environment: never inherit a production DB/key.
    const env: NodeJS.ProcessEnv = {
      SystemRoot: process.env.SystemRoot, PATH: process.env.PATH,
      TEMP: process.env.TEMP, TMP: process.env.TMP,
      NODE_ENV: 'test', PORT: target.port,
      DATABASE_URL: `postgres://postgres@127.0.0.1:${port}/tenka_resilience_gate1_test`,
      JWT_SECRET: 'fictional-gate1-only-jwt-secret', BCRYPT_ROUNDS: '4',
      FINANCE_RECONCILIATION_HOURS: '0', CORS_ORIGIN: '*',
    };
    // Only these two runtime modules differ from the pre-stage-1 backend.
    // Compile their recorded baseline in memory for real compatibility checks.
    const legacyEntrypoint = `
      const Module=require('node:module'),ts=require('typescript'),cp=require('node:child_process'),path=require('node:path');
      const changed=cp.execFileSync('git',['diff','--name-only','--diff-filter=M','b82887c','--','src/'],{encoding:'utf8'})
        .trim().split(String.fromCharCode(10)).map(name=>name.trim()).filter(name=>name && !name.endsWith('.test.ts'));
      if(changed.some(name=>!['backend/src/db/pool.ts','backend/src/finance/worker.ts'].includes(name)))
        throw new Error('Legacy Gate 1 overlay is only valid for the bounded stage-1 runtime diff.');
      for(const name of ['db/pool','finance/worker']) {
        const filename=path.resolve('dist',name+'.js');
        const source=cp.execFileSync('git',['show','b82887c:backend/src/'+name+'.ts'],{encoding:'utf8'});
        const loaded=new Module(filename,module); loaded.filename=filename; loaded.paths=Module._nodeModulePaths(path.dirname(filename));
        require.cache[filename]=loaded;
        loaded._compile(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,filename);
      }
      require('./dist/index.js');
    `;
    // Compatibility only: all existing runtime modules changed by B2 are loaded
    // from the exact B1 commit. New app/probe modules are unused by its index.
    const stage1Entrypoint = `
      const Module=require('node:module'),ts=require('typescript'),cp=require('node:child_process'),path=require('node:path');
      const names=['env','db/migrate','modules/dbError','index'];
      const changed=cp.execFileSync('git',['diff','--name-only','--diff-filter=M','45f0739','--','src/'],{encoding:'utf8'})
        .trim().split(String.fromCharCode(10)).map(name=>name.trim()).filter(name=>name && !name.endsWith('.test.ts'));
      if(changed.some(name=>!names.some(module=>'backend/src/'+module+'.ts'===name)))
        throw new Error('Gate 2 baseline overlay is only valid for the bounded B2 runtime diff.');
      for(const name of names) {
        const filename=path.resolve('dist',name+'.js');
        const source=cp.execFileSync('git',['show','45f0739:backend/src/'+name+'.ts'],{encoding:'utf8'});
        const loaded=new Module(filename,module); loaded.filename=filename; loaded.paths=Module._nodeModulePaths(path.dirname(filename));
        require.cache[filename]=loaded;
        loaded._compile(ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,filename);
      }
    `;
    if (legacyBackend && gate2Baseline) throw new Error('Select exactly one baseline.');
    api = spawn(process.execPath, legacyBackend ? ['-e', legacyEntrypoint] : gate2Baseline ? ['-e', stage1Entrypoint] : ['dist/index.js'],
      { cwd: backend, env, stdio: 'ignore', windowsHide: true });
    const originalPid = api.pid;
    await until(async () => {
      if (api!.exitCode !== null) throw new Error('Disposable API exited during startup.');
      try { return (await fetch(`${API_BASE_URL}/ready`)).ok; } catch { return false; }
    });
    // Seed via the real service and only into the newly created empty database.
    execFileSync(process.execPath, ['-e',
      "const {createUser}=require('./dist/auth/service'); const {closeDb}=require('./dist/db/pool'); createUser({email:'gate1@example.invalid',password:'fictional-gate1-only-password',name:'Conta fictícia Gate 1',role:'admin'}).then(closeDb).catch(()=>process.exit(1));",
    ], { cwd: backend, env, stdio: 'ignore', timeout: 10_000, windowsHide: true });
    const login = await fetch(`${API_BASE_URL}/auth/login`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'gate1@example.invalid', password: 'fictional-gate1-only-password' }),
    });
    expect(login.status).toBe(200);
    const session = await login.json() as { accessToken: string; refreshToken: string };
    saveTokens(session);
    await expect(apiRequest('/auth/me')).resolves.toMatchObject({ profile: { role: 'admin' } });

    if (gate2 && !gate2Baseline) {
      const ready = await fetch(`${API_BASE_URL}/ready`, { headers: { Origin: 'http://localhost:5173', 'X-Request-Id': 'gate2:contract' } });
      expect(ready.status).toBe(200);
      expect(await ready.json()).toMatchObject({ status: 'ready', state: 'ready', db: true });
      expect(ready.headers.get('X-Request-Id')).toBe('gate2:contract');
      expect(ready.headers.get('Cache-Control')).toBe('no-store');
      expect(ready.headers.get('Access-Control-Expose-Headers')).toContain('Retry-After');
      render(<MemoryRouter initialEntries={['/protected']}><AuthProvider>
        <RequireAdmin><ConnectionStatus active /><input aria-label="Rascunho fictício" defaultValue="original" /></RequireAdmin>
      </AuthProvider></MemoryRouter>);
      const input = await screen.findByLabelText('Rascunho fictício');
      fireEvent.change(input, { target: { value: 'Edição preservada durante queda' } });
      docker('stop', '-t', '1', container);
      await until(async () => (await fetch(`${API_BASE_URL}/ready`)).status === 503);
      // A real domain response drives the same shared notice used by PanelLayout.
      await act(async () => { await expect(apiRequest('/auth/me')).rejects.toMatchObject({ status: 503, code: 'service-unavailable', retryAfterSeconds: 5 }); });
      expect(screen.getByLabelText('Rascunho fictício')).toBe(input);
      expect(input).toHaveValue('Edição preservada durante queda');
      expect(loadTokens()?.refreshToken).toBe(session.refreshToken);
      expect(screen.getByRole('status')).toHaveTextContent('Serviço temporariamente indisponível');
      docker('start', container);
      await until(async () => (await fetch(`${API_BASE_URL}/ready`)).status === 200);
      await screen.findByText(/Serviço disponível novamente/, {}, { timeout: 15_000 });
      expect(screen.getByLabelText('Rascunho fictício')).toBe(input);
      expect(input).toHaveValue('Edição preservada durante queda');
      expect(api.pid).toBe(originalPid);
      cleanup();
    }

    if (legacyBackend || gate2Baseline) {
      if (gate2Baseline) expect(await (await fetch(`${API_BASE_URL}/ready`)).json()).not.toHaveProperty('state');
      saveTokens({ accessToken: 'fictional-expired-access', refreshToken: session.refreshToken });
      render(<MemoryRouter initialEntries={['/protected']}><AuthProvider>
        <RequireAdmin><p>Conteúdo protegido fictício</p></RequireAdmin>
      </AuthProvider></MemoryRouter>);
      await screen.findByText('Conteúdo protegido fictício', {}, { timeout: 10_000 });
      expect(loadTokens()?.refreshToken).not.toBe(session.refreshToken);
      expect(api.exitCode).toBeNull();
      return; // Baseline is a compatibility check, never a fault-tolerance claim.
    }

    // The same healthy API retains idle pool connections; stop the whole DB.
    docker('stop', '-t', '1', container);
    await until(async () => {
      try { return (await fetch(`${API_BASE_URL}/ready`)).status === 503; } catch { return false; }
    });
    expect((await fetch(`${API_BASE_URL}/health`)).status).toBe(200);
    expect(api.exitCode).toBeNull();
    // Expired access forces a real refresh while Postgres is unavailable.
    saveTokens({ accessToken: 'fictional-expired-access', refreshToken: session.refreshToken });
    const listener = vi.fn(); const unsubscribe = onUnauthorized(listener);
    try {
      render(<MemoryRouter initialEntries={['/protected']}><AuthProvider>
        <RequireAdmin><p>Conteúdo protegido fictício</p></RequireAdmin>
      </AuthProvider></MemoryRouter>);
      await screen.findByRole('button', { name: 'Tentar novamente' }, { timeout: 10_000 });
      expect(screen.queryByText('Conteúdo protegido fictício')).not.toBeInTheDocument();
      expect(loadTokens()?.refreshToken).toBe(session.refreshToken);
      expect(listener).not.toHaveBeenCalled();

      docker('start', container);
      expect(docker('port', container, '5432/tcp')).toBe(`127.0.0.1:${port}`);
      await until(() => {
        try { docker('exec', container!, 'pg_isready', '-U', 'postgres'); return true; } catch { return false; }
      });
      // Readiness inside the container alone does not prove host/API recovery.
      await until(async () => {
        if (api!.exitCode !== null) throw new Error('API exited during database recovery.');
        try { return (await fetch(`${API_BASE_URL}/ready`)).ok; } catch { return false; }
      });
      fireEvent.click(screen.getByRole('button', { name: 'Tentar novamente' }));
      await screen.findByText('Conteúdo protegido fictício', {}, { timeout: 10_000 });
      expect(loadTokens()?.refreshToken).not.toBe(session.refreshToken);
      expect(listener).not.toHaveBeenCalled();
      expect(api.pid).toBe(originalPid);
      expect(api.exitCode).toBeNull();
      expect((await fetch(`${API_BASE_URL}/ready`)).status).toBe(200);
    } finally { unsubscribe(); }
  }, 60_000);
});
