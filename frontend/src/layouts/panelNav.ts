import {
  CalendarDays, Sun, BriefcaseBusiness,
  Building2,
  FolderKanban,
  LayoutDashboard,
  LayoutPanelLeft,
  LifeBuoy,
  MessageSquare,
  UserRound,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import { gestaoV2 } from '../features/panel/gestao';
import type { PanelRole } from '../lib/supabase/database.types';

export interface PanelNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /** Telas irmãs, mostradas como abas no topo. A primeira é o próprio `to`. */
  tabs?: { to: string; label: string }[];
}

export interface PanelNavGroup {
  /** Título do grupo na barra lateral. `null` = sem título. */
  label: string | null;
  items: PanelNavItem[];
}

/** Menu do painel novo: poucas áreas; o que é parente vira aba (`tabs`) no topo da tela. */
function gestaoNav(role: PanelRole | null): PanelNavGroup[] {
  if (role === 'client') return [{ label: null, items: [
    { to: '/painel/visao-geral', label: 'Início', icon: LayoutDashboard },
    { to: '/painel/meus-projetos', label: 'Projetos', icon: FolderKanban, tabs: [
      { to: '/painel/meus-projetos', label: 'Meus projetos' }, { to: '/painel/revisoes', label: 'Revisões' }] },
    { to: '/painel/pedidos', label: 'Pedidos e assinaturas', icon: ShoppingBag },
    { to: '/painel/suporte', label: 'Suporte', icon: LifeBuoy },
  ] }];

  const admin = role === 'admin';
  const trabalho: PanelNavGroup = { label: null, items: [
    { to: '/painel/hoje', label: 'Hoje', icon: Sun },
    { to: '/painel/diarias', label: 'Diárias', icon: CalendarDays, tabs: [
      { to: '/painel/diarias', label: 'Semana' }, { to: '/painel/equipe', label: 'Carga da equipe' }] },
    { to: '/painel/projetos', label: 'Projetos', icon: FolderKanban, tabs: admin ? [
      { to: '/painel/projetos', label: 'Projetos' }, { to: '/painel/entregas', label: 'Entregas' }] : undefined },
    ...(admin ? [
      { to: '/painel/atendimento', label: 'Atendimento', icon: MessageSquare },
      { to: '/painel/comercial', label: 'Comercial', icon: BriefcaseBusiness },
    ] : []),
  ] };
  if (!admin) return [trabalho];

  return [trabalho, { label: 'Gestão', items: [
    { to: '/painel/admin/clientes', label: 'Pessoas', icon: Users, tabs: [
      { to: '/painel/admin/clientes', label: 'Clientes' }, { to: '/painel/admin/usuarios', label: 'Usuários' }] },
    { to: '/painel/admin/financeiro', label: 'Financeiro', icon: Wallet },
    { to: '/painel/admin/loja', label: 'Loja', icon: ShoppingBag },
    { to: '/painel/admin/configuracoes', label: 'Configurações', icon: Settings, tabs: [
      { to: '/painel/admin/configuracoes', label: 'Conexões' },
      { to: '/painel/admin/configuracoes/lembretes', label: 'Lembretes' },
      { to: '/painel/admin/site', label: 'Site' },
      { to: '/painel/admin/configuracoes/registro-de-auditoria', label: 'Auditoria' }] },
  ] }];
}

/** Item do menu e aba da tela aberta. O endereço mais longo vence; `null` fora do menu (Meu perfil). */
export function currentNav(role: PanelRole | null, pathname: string) {
  return panelNavFor(role).flatMap((group) => group.items)
    .flatMap((item) => (item.tabs ?? [item]).map((tab) => ({ item, tab })))
    .filter(({ tab }) => `${pathname}/`.startsWith(`${tab.to}/`))
    .sort((a, b) => b.tab.to.length - a.tab.to.length)[0] ?? null;
}

/**
 * A navegação do Painel em UM lugar.
 *
 * A barra lateral e o menu do mobile leem daqui, e o papel decide o que existe.
 * Isto é a camada da INTERFACE: esconder um item nunca é a proteção — cada rota
 * ainda passa por <RequireStaff>/<RequireAdmin>, e a API por `staffOnly` /
 * `adminOnly`. Aqui é só para ninguém ver porta que não pode abrir.
 */
export function panelNavFor(role: PanelRole | null): PanelNavGroup[] {
  if (gestaoV2) return gestaoNav(role);
  if (role === 'client') {
    return [
      {
        label: null,
        items: [
          { to: '/painel/visao-geral', label: 'Visão geral', icon: LayoutDashboard },
          { to: '/painel/meus-projetos', label: 'Meus projetos', icon: FolderKanban },
          { to: '/painel/pedidos', label: 'Pedidos e assinaturas', icon: ShoppingBag },
          { to: '/painel/suporte', label: 'Suporte', icon: LifeBuoy },
          { to: '/painel/configuracoes', label: 'Meu perfil', icon: UserRound },
        ],
      },
    ];
  }

  const operacao: PanelNavGroup = {
    label: null,
    items: [
      { to: '/painel/projetos', label: 'Projetos', icon: FolderKanban },
      ...(role === 'admin'
        ? [{ to: '/painel/atendimento', label: 'Atendimento', icon: MessageSquare }]
        : []),
      { to: '/painel/configuracoes', label: 'Meu perfil', icon: UserRound },
    ],
  };

  if (role !== 'admin') return [operacao];

  return [
    operacao,
    {
      label: 'Administração',
      items: [
        { to: '/painel/admin', label: 'Visão geral', icon: ShieldCheck },
        { to: '/painel/admin/clientes', label: 'Clientes', icon: Building2 },
        { to: '/painel/admin/usuarios', label: 'Usuários', icon: Users },
        { to: '/painel/admin/financeiro', label: 'Financeiro', icon: Wallet },
        { to: '/painel/admin/loja', label: 'Loja', icon: ShoppingBag },
        { to: '/painel/admin/site', label: 'Site', icon: LayoutPanelLeft },
        { to: '/painel/admin/configuracoes', label: 'Configurações', icon: Settings },
      ],
    },
  ];
}
