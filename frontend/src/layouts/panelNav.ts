import {
  CalendarDays, Sun, UsersRound, PackageCheck, BriefcaseBusiness,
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
  /** Só marca ativo no caminho exato (usado na raiz de /painel/admin). */
  end?: boolean;
}

export interface PanelNavGroup {
  /** Título do grupo na barra lateral. `null` = sem título. */
  label: string | null;
  items: PanelNavItem[];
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
  if (role === 'client') {
    return [
      {
        label: null,
        items: [
          { to: '/painel/visao-geral', label: 'Visão geral', icon: LayoutDashboard },
          { to: '/painel/meus-projetos', label: 'Meus projetos', icon: FolderKanban },
          ...(gestaoV2 ? [{ to: '/painel/revisoes', label: 'Revisões', icon: PackageCheck }] : []),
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
      ...(gestaoV2 ? [
        { to: '/painel/hoje', label: 'Hoje', icon: Sun },
        { to: '/painel/diarias', label: 'Diárias', icon: CalendarDays },
        { to: '/painel/equipe', label: 'Equipe', icon: UsersRound },
      ] : []),
      ...(gestaoV2 && role === 'admin' ? [
        { to: '/painel/comercial', label: 'Comercial', icon: BriefcaseBusiness },
        { to: '/painel/entregas', label: 'Entregas', icon: PackageCheck },
      ] : []),
      { to: '/painel/projetos', label: 'Projetos', icon: FolderKanban },
      ...(role === 'admin'
        ? [{ to: '/painel/atendimento', label: 'Atendimento', icon: MessageSquare }]
        : []),
      // No painel novo, "Meu perfil" fica só no menu da conta (canto de cima).
      ...(gestaoV2 ? [] : [{ to: '/painel/configuracoes', label: 'Meu perfil', icon: UserRound }]),
    ],
  };

  if (role !== 'admin') return [operacao];

  return [
    operacao,
    {
      label: 'Administração',
      items: [
        { to: '/painel/admin', label: 'Visão geral', icon: ShieldCheck, end: true },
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
