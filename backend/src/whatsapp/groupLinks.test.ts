import { PGlite } from '@electric-sql/pglite';
import type { PoolClient } from 'pg';
import { expect, it } from 'vitest';
import { parseGroupMembers } from './evolution';
import { linkConversationIfFree, memberKey, projectForGroupMember, projectIdByPhone } from './repo';

it('lê participantes em formato telefone e @lid com phoneNumber', () => {
  expect(parseGroupMembers({ groups: [
    { id: '120363000@g.us', subject: 'Tenka x MFE', participants: [
      { id: '5511999991234@s.whatsapp.net' },
      { id: '123456789@lid', phoneNumber: '5521988887777@s.whatsapp.net' },
      { id: '987654321@lid' },
    ] },
    { id: '5511@s.whatsapp.net', subject: 'não é grupo' },
  ] })).toEqual([
    { jid: '120363000@g.us', subject: 'Tenka x MFE', phones: ['5511999991234', '5521988887777'] },
  ]);
  expect(parseGroupMembers([])).toEqual([]);
});

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

it('acha o projeto pelo telefone do projeto ou do cliente e não troca vínculo', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table public.clients (id uuid primary key, phone text not null default '', archived_at timestamptz);
      create table public.projects (id uuid primary key, client_id uuid, client_phone text not null default '',
        status text not null, archived_at timestamptz, created_at timestamptz not null default now());
      create table public.client_representatives (client_id uuid, member_key text);
      insert into public.client_representatives values ('${id(90)}', '3197776666');
      create table public.wa_conversations (id uuid primary key, project_id uuid,
        is_internal boolean not null default false);
      insert into public.clients values ('${id(90)}', '(21) 98888-7777', null), ('${id(91)}', '11 97777-0000', now());
      insert into public.projects (id, client_id, client_phone, status, created_at) values
        ('${id(1)}', '${id(90)}', '', 'finalizado', '2026-12-01'),
        ('${id(2)}', '${id(90)}', '', 'em_andamento', '2026-10-01'),
        ('${id(3)}', null, '(11) 99999-1234', 'em_andamento', '2026-10-01'),
        ('${id(4)}', '${id(91)}', '', 'em_andamento', '2026-10-01');
      insert into public.wa_conversations values ('${id(10)}', null, false), ('${id(11)}', '${id(3)}', false),
        ('${id(12)}', null, true);
    `);
    const client = db as unknown as PoolClient;
    // Produção ganha de entregue, mesmo sendo mais antigo.
    expect(await projectIdByPhone(client, '5521988887777')).toBe(id(2));
    expect(await projectIdByPhone(client, '5511999991234')).toBe(id(3));
    // Cliente arquivado e telefone curto não casam.
    expect(await projectIdByPhone(client, '5511977770000')).toBeNull();
    expect(await projectIdByPhone(client, '')).toBeNull();

    // Grupo: chave estrita DDD + 8 dígitos. Outro DDD não casa; 9º dígito omitido casa.
    expect(memberKey('(21) 98888-7777')).toBe(memberKey('552188887777'));
    expect(await projectForGroupMember(client, '5531988887777')).toBeNull();
    expect(await projectForGroupMember(client, '552188887777')).toEqual({ projectId: id(2), owner: id(90) });
    expect(await projectForGroupMember(client, '5511999991234')).toEqual({ projectId: id(3), owner: id(3) });

    // Representante do cliente vincula conversa individual e grupo.
    expect(await projectIdByPhone(client, '5531997776666')).toBe(id(2));
    expect(await projectForGroupMember(client, '553197776666')).toEqual({ projectId: id(2), owner: id(90) });

    expect(await linkConversationIfFree(client, id(10), id(2))).toBe(true);
    expect(await linkConversationIfFree(client, id(11), id(2))).toBe(false);
    expect(await linkConversationIfFree(client, id(12), id(2))).toBe(false);
    const { rows } = await db.query<{ id: string; project_id: string | null }>(
      'select id, project_id from public.wa_conversations order by id');
    expect(rows.map((r) => r.project_id)).toEqual([id(2), id(3), null]);
  } finally {
    await db.close();
  }
});
