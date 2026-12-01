import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('guarda cada chamada uma vez por instância', async () => {
  const db = new PGlite();
  try {
    await db.exec('create table public.wa_instances (id uuid primary key);');
    await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0063_whatsapp_sales_calls.sql'), 'utf8'));
    const instance = '11111111-1111-4111-8111-111111111111';
    await db.query('insert into public.wa_instances (id) values ($1)', [instance]);
    const insert = `insert into public.wa_sales_calls (instance_id, call_id, phone, started_at)
      values ($1, 'call-1', '5511999990001', now()) on conflict (instance_id, call_id) do nothing`;
    await db.query(insert, [instance]);
    await db.query(insert, [instance]);
    expect((await db.query('select id from public.wa_sales_calls')).rows).toHaveLength(1);
  } finally {
    await db.close();
  }
});
