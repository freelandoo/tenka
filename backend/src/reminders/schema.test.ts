import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

describe('migração dos lembretes internos', () => {
  it('permite vários rascunhos e rejeita dias inválidos e semanais com mais de um dia', async () => {
    const db = new PGlite();
    try {
      await db.exec(`
        create schema if not exists public;
        create table public.profiles (id uuid primary key);
        create table public.wa_conversations (id uuid primary key);
        create function public.touch_updated_at() returns trigger language plpgsql as $$
        begin new.updated_at := now(); return new; end $$;
      `);
      await db.exec(readFileSync(resolve(process.cwd(), 'migrations/0051_internal_reminders.sql'), 'utf8'));
      const insert = `insert into public.internal_reminders
        (name, cadence, weekdays, local_time, section_keys) values
        ($1, $2, $3::smallint[], '08:00', array['agenda'])`;
      await db.query(insert, ['Manhã', 'daily', [1, 2, 3, 4, 5]]);
      await db.query(insert, ['Tarde', 'daily', [1, 2, 3, 4, 5]]);
      const rows = await db.query<{ enabled: boolean; time_zone: string }>(
        'select enabled, time_zone from public.internal_reminders');
      expect(rows.rows).toHaveLength(2);
      expect(rows.rows[0]).toMatchObject({ enabled: false, time_zone: 'America/Sao_Paulo' });
      await expect(db.query(insert, ['Inválido', 'daily', [0]])).rejects.toThrow();
      await expect(db.query(insert, ['Semanal', 'weekly', [1, 2]])).rejects.toThrow();
    } finally {
      await db.close();
    }
  });
});
