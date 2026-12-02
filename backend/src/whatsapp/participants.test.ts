import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import { expect, it } from 'vitest';
import { participantPhones } from './evolution';
import { conversationDetails } from './participants';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

it('participantes da Evolution: telefone direto e @lid com phoneNumber', () => {
  expect(participantPhones([
    { id: '5511999991234@s.whatsapp.net', admin: 'superadmin' },
    { id: '1234@lid', phoneNumber: '5521988887777@s.whatsapp.net' },
    { id: '5678@lid' },
  ])).toEqual(['5511999991234', '5521988887777']);
});

it('classifica Tenka, equipe (manual e automática), cliente e desconhecido', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table public.profiles (id uuid primary key, name text not null);
      create table public.clients (id uuid primary key, name text not null, phone text not null default '');
      create table public.projects (id uuid primary key, name text not null, status text not null,
        client_id uuid, client_name text not null default '', client_phone text not null default '');
      create table public.wa_messages (conversation_id uuid, sender_phone text, sender_name text, sent_at timestamptz);
      create table public.wa_team_numbers (member_key text primary key, phone text, profile_id uuid);
      create table public.personal_report_settings (user_id uuid, phone text, verified_at timestamptz);
      create table public.wa_instances (connected_number text);
      create table public.client_representatives (id uuid, client_id uuid, name text, role text, member_key text);
      insert into public.client_representatives values ('${id(7)}', '${id(90)}', 'Dona Ana', 'dona', '1144443333');
      insert into public.profiles values ('${id(1)}', 'Alex'), ('${id(2)}', 'Bia');
      insert into public.clients values ('${id(90)}', 'MFE Refrigeração', '(11) 95555-4444');
      insert into public.projects values ('${id(5)}', 'Site MFE', 'em_andamento', '${id(90)}', '', '');
      insert into public.wa_team_numbers values ('1166665555', '5511966665555', '${id(1)}');
      insert into public.personal_report_settings values ('${id(2)}', '5511933332222', now());
      insert into public.wa_instances values ('5511900001111');
      insert into public.wa_messages values
        ('${id(9)}', '5511955554444', 'Rodrigo Machado', '2026-12-01T10:00Z'),
        ('${id(9)}', '5511977778888', 'Fulano', '2026-12-01T11:00Z');
    `);
    const details = await conversationDetails(db as unknown as Pool,
      { id: id(9), is_group: true, phone: '', push_name: 'Tenka x MFE', project_id: id(5) },
      ['5511900001111', '5511966665555', '551133332222', '5511955554444', '5511977778888', '5511944443333']);
    expect(details.source).toBe('whatsapp');
    expect(details.project).toEqual({ id: id(5), name: 'Site MFE', status: 'em_andamento', clientId: id(90), clientName: 'MFE Refrigeração' });
    expect(details.participants.map((p) => [p.label, p.role, p.teamSource])).toEqual([
      ['Número da Tenka', 'tenka', null],
      ['Alex', 'equipe', 'manual'],
      ['Bia', 'equipe', 'automatico'],
      ['Dona Ana', 'cliente', null],
      ['Rodrigo Machado', 'cliente', null],
      ['Fulano', 'desconhecido', null],
    ]);

    // Sem a Evolution, sobra quem já escreveu.
    const fallback = await conversationDetails(db as unknown as Pool,
      { id: id(9), is_group: true, phone: '', push_name: '', project_id: null }, null);
    expect(fallback.source).toBe('mensagens');
    expect(fallback.participants.map((p) => p.label)).toEqual(['Fulano', 'Rodrigo Machado']);
  } finally {
    await db.close();
  }
});
