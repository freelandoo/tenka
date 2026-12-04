import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, expect, it, vi } from 'vitest';

let db: PGlite;
let instanceId = '11111111-1111-4111-8111-111111111111';
vi.mock('../db/pool', () => ({ withActor: async (_actor: null, fn: (db: PGlite) => Promise<unknown>) => fn(db) }));
vi.mock('./repo', () => ({ currentInstance: async () => ({
  id: instanceId, connected_number: '5511999990000',
}) }));

import { processWhatsappEvent } from './ingest';

afterEach(async () => { await db?.close(); });

it('conta uma oferta de saída por instância e atualiza toque, aceite e fim', async () => {
  db = new PGlite();
  await db.exec('create table public.wa_instances (id uuid primary key);');
  await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0063_whatsapp_sales_calls.sql'), 'utf8'));
  await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0088_sales_call_states.sql'), 'utf8'));
  await db.query('insert into wa_instances values ($1),($2)',
    [instanceId, '22222222-2222-4222-8222-222222222222']);
  const base = { id: 'call-1', from: '5511999990000@s.whatsapp.net',
    chatId: '5511999990001@s.whatsapp.net', date: '2026-11-30T13:00:00Z' };
  const ingest = (data: object) => processWhatsappEvent({ event: 'call', instance: 'tenka', data });

  expect(await ingest({ ...base, status: 'accept' })).toMatchObject({ kind: 'call', saved: false });
  expect(await ingest({ ...base, from: '5511999990001@s.whatsapp.net', status: 'offer' }))
    .toMatchObject({ kind: 'ignored' });
  expect(await ingest({ ...base, status: 'offer' })).toMatchObject({ kind: 'call', saved: true });
  expect(await ingest({ ...base, status: 'offer' })).toMatchObject({ kind: 'call', saved: false });
  for (const [status, seconds] of [['ringing', 1], ['accept', 2], ['terminate', 3]] as const) {
    expect(await ingest({ ...base, status, date: `2026-11-30T13:00:0${seconds}Z` }))
      .toMatchObject({ kind: 'call', saved: true });
  }
  expect(await ingest({ ...base, status: 'ringing', date: '2026-11-30T13:00:00Z' }))
    .toMatchObject({ kind: 'call', saved: false });
  const rows = await db.query<{ call_id: string; last_status: string }>(
    'select call_id,last_status from wa_sales_calls');
  expect(rows.rows).toEqual([{ call_id: 'call-1', last_status: 'terminate' }]);
  instanceId = '22222222-2222-4222-8222-222222222222';
  expect(await ingest({ ...base, status: 'offer' })).toMatchObject({ kind: 'call', saved: true });
  expect((await db.query('select id from wa_sales_calls')).rows).toHaveLength(2);
});
