import { expect, it, vi } from 'vitest';
import { currentNav, panelNavFor } from './panelNav';

vi.mock('../features/panel/gestao', () => ({ gestaoV2: true }));

const labels = (role: 'admin' | 'staff' | 'client') =>
  panelNavFor(role).flatMap((group) => group.items.map((item) => item.label));

it('mostra a cada papel só as áreas dele', () => {
  expect(labels('admin')).toEqual(['Hoje', 'Diárias', 'Projetos', 'Atendimento', 'Comercial', 'Pessoas', 'Financeiro', 'Loja', 'Configurações']);
  expect(labels('staff')).toEqual(['Hoje', 'Diárias', 'Projetos']);
  expect(labels('client')).toEqual(['Início', 'Projetos', 'Pedidos e assinaturas', 'Suporte']);
  const staffTabs = panelNavFor('staff').flatMap((group) => group.items.flatMap((item) => item.tabs ?? []));
  expect(staffTabs.map((tab) => tab.to)).not.toContain('/painel/entregas');
});

it.each([
  ['/painel/entregas', 'Projetos', 'Entregas'],
  ['/painel/equipe', 'Diárias', 'Carga da equipe'],
  ['/painel/admin/usuarios', 'Pessoas', 'Usuários'],
  ['/painel/admin/site', 'Configurações', 'Site'],
  ['/painel/admin/configuracoes/registro-de-auditoria', 'Configurações', 'Auditoria'],
  ['/painel/admin/configuracoes/', 'Configurações', 'Conexões'],
])('%s acende %s na aba %s', (path, item, tab) => {
  const current = currentNav('admin', path);
  expect([current?.item.label, current?.tab.label]).toEqual([item, tab]);
});

it('não acende nada em Meu perfil', () => expect(currentNav('admin', '/painel/configuracoes')).toBeNull());

it('com a flag desligada mantém o menu do painel anterior', async () => {
  vi.resetModules();
  vi.doMock('../features/panel/gestao', () => ({ gestaoV2: false }));
  const legacy = await import('./panelNav');
  const names = (role: 'admin' | 'staff' | 'client') => legacy.panelNavFor(role).flatMap((group) => group.items.map((item) => item.label));
  expect(names('admin')).toEqual(['Projetos', 'Atendimento', 'Meu perfil', 'Visão geral', 'Clientes', 'Usuários', 'Financeiro', 'Loja', 'Site', 'Configurações']);
  expect(names('staff')).toEqual(['Projetos', 'Meu perfil']);
  expect(names('client')).toEqual(['Visão geral', 'Meus projetos', 'Pedidos e assinaturas', 'Suporte', 'Meu perfil']);
  expect(legacy.currentNav('admin', '/painel/admin/site')?.item.label).toBe('Site');
  expect(legacy.currentNav('admin', '/painel/admin')?.item.label).toBe('Visão geral');
});
