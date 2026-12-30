import { ClientLink } from '../../../features/clients/ClientLink';
import { gestaoV2 } from '../../../features/panel/gestao';
import { useDraftClose } from '../../../features/panel/useDraftClose';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Briefcase, LoaderCircle, RefreshCw, Search, ShieldCheck, UserPlus } from 'lucide-react';
import type { ClientWithTotals, PanelRole } from '../../../lib/supabase/database.types';
import { PANEL_ROLE_LABELS } from '../../../lib/supabase/database.types';
import * as usersService from '../../../features/users/usersService';
import type { UserWithProjects } from '../../../features/users/usersService';
import { fetchClients } from '../../../features/clients/clientsService';
import { useAuth } from '../../../features/auth/AuthContext';
import { useToast } from '../../../features/panel/ToastContext';
import { PanelOverlay } from '../../../features/panel/PanelOverlay';
import { formatDate, initials } from '../../../features/panel/format';

const createUserSchema = z
  .object({
    name: z.string().trim().min(2, 'Informe o nome completo.'),
    email: z.string().trim().min(3, 'Informe o usuário.'),
    password: z.string().min(8, 'A senha precisa de no mínimo 8 caracteres.'),
    role: z.enum(['admin', 'staff', 'client']),
    /** Só para `role: 'client'` — é o recorte que a conta vai enxergar. */
    clientId: z.string().optional(),
  })
  // Conta de cliente SEM cliente vinculado não teria recorte nenhum: o backend
  // recusa (e o banco também, pela constraint da migration 0017). Barrar aqui
  // é só para o erro aparecer no campo certo.
  .refine((data) => data.role !== 'client' || Boolean(data.clientId), {
    path: ['clientId'],
    message: 'Escolha o cliente que esta conta vai acessar.',
  });
type CreateUserForm = z.infer<typeof createUserSchema>;

// O backend usa o mesmo código 'email-taken' (a coluna única ainda se chama
// `email`), mas para o admin isso é colisão de LOGIN — traduz para uma frase
// clara em vez de vazar o código cru no toast.
const CREATE_USER_ERRORS: Record<string, string> = {
  'email-taken': 'Já existe um usuário com esse login. Escolha outro.',
  'invalid-body': 'Confira os campos e tente novamente.',
  'client-required': 'Conta de cliente precisa de um cliente vinculado.',
  'client-not-found': 'O cliente escolhido não existe mais. Recarregue a lista.',
};

type RoleFilter = 'todos' | PanelRole;

function roleChipClass(role: PanelRole): string {
  if (role === 'admin') return 'role-chip role-chip--admin';
  if (role === 'client') return 'role-chip role-chip--client';
  return 'role-chip';
}

interface ConfirmState {
  user: UserWithProjects;
  action: 'promote' | 'demote' | 'deactivate' | 'activate';
}

const CONFIRM_COPY: Record<ConfirmState['action'], { title: string; body: string; cta: string }> = {
  promote: {
    title: 'Promover a administrador?',
    body: 'Administradores veem todos os projetos e valores, entram na área de Administração e gerenciam usuários.',
    cta: 'Sim, promover',
  },
  demote: {
    title: 'Rebaixar para equipe?',
    body: 'O usuário passará a ver somente os projetos em que estiver atribuído e perde a área de Administração.',
    cta: 'Sim, rebaixar',
  },
  deactivate: {
    title: 'Desativar usuário?',
    body: 'O usuário perde o acesso ao painel imediatamente. Nada é excluído.',
    cta: 'Sim, desativar',
  },
  activate: {
    title: 'Reativar usuário?',
    body: 'O usuário volta a ter acesso ao painel com a função atual.',
    cta: 'Sim, reativar',
  },
};

export default function AdminUsersPage() {
  const { profile: me } = useAuth();
  const { toast } = useToast();
  const [users, setUsers] = useState<UserWithProjects[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [search, setSearch] = useState('');
  const [access, setAccess] = useState('all');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('todos');
  const [creating, setCreating] = useState(false);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setLoadFailed(false);
      const rows = await usersService.fetchUsers();
      setUsers(rows);
    } catch {
      setLoadFailed(true);
      setUsers([]);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    if (!users) return [];
    const term = search.trim().toLowerCase();
    return users.filter((user) => {
      if (access !== 'all' && user.active !== (access === 'active')) return false;
      if (roleFilter !== 'todos' && user.role !== roleFilter) return false;
      if (!term) return true;
      return (
        user.name.toLowerCase().includes(term) ||
        (user.email ?? '').toLowerCase().includes(term)
      );
    });
  }, [users, search, roleFilter, access]);

  const activeAdminCount = useMemo(
    () => (users ?? []).filter((u) => u.role === 'admin' && u.active).length,
    [users],
  );

  const isLastActiveAdmin = (user: UserWithProjects) =>
    user.role === 'admin' && user.active && activeAdminCount <= 1;

  const applyConfirm = async () => {
    if (!confirm) return;
    const { user, action } = confirm;
    setBusy(true);
    try {
      if (action === 'promote') await usersService.setUserRole(user.id, 'admin');
      if (action === 'demote') await usersService.setUserRole(user.id, 'staff');
      if (action === 'deactivate') await usersService.setUserActive(user.id, false);
      if (action === 'activate') await usersService.setUserActive(user.id, true);
      toast('success', 'Usuário atualizado.');
      setConfirm(null);
      await load();
    } catch (error) {
      toast(
        'error',
        error instanceof Error ? error.message : 'Falha ao atualizar o usuário.',
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 1080, width: '100%', margin: '0 auto' }}>
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 14,
          flexWrap: 'wrap',
          marginBottom: 20,
        }}
      >
        <div>
          <p className="panel-eyebrow" style={{ marginBottom: 6 }}>
            Administração
          </p>
          <h1 style={{ fontSize: 23, fontWeight: 700 }}>Usuários</h1>
        </div>
        <div style={{ flex: 1 }} />
        <button
          type="button"
          className="panel-btn panel-btn--primary"
          onClick={() => setCreating(true)}
        >
          <UserPlus size={16} aria-hidden="true" />
          Novo usuário
        </button>
      </header>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 18 }}>
        <div style={{ position: 'relative', flex: '1 1 240px' }}>
          <Search
            size={15}
            aria-hidden="true"
            style={{
              position: 'absolute',
              left: 14,
              top: '50%',
              translate: '0 -50%',
              color: 'var(--panel-text-faint)',
            }}
          />
          <input
            className="panel-input"
            style={{ paddingLeft: 40 }}
            placeholder="Buscar por nome ou login…"
            aria-label="Buscar usuários"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <select
          className="panel-select"
          style={{ width: 'auto' }}
          aria-label="Filtrar por função"
          value={roleFilter}
          onChange={(event) => setRoleFilter(event.target.value as RoleFilter)}
        >
          <option value="todos">Todas as funções</option>
          <option value="admin">Administradores</option>
          <option value="staff">Equipe</option>
          <option value="client">Clientes</option>
        </select>
        {gestaoV2 && <select className="panel-select" aria-label="Filtrar por acesso" style={{ width: 'auto' }}
          value={access} onChange={event => setAccess(event.target.value)}>
          <option value="all">Todos os acessos</option>
          <option value="active">Ativos</option>
          <option value="inactive">Inativos</option>
        </select>}
      </div>

      {users === null ? (
        <p style={{ color: 'var(--panel-text-faint)', fontSize: 14 }}>Carregando usuários…</p>
      ) : loadFailed ? (
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <p style={{ color: 'var(--panel-danger)', fontSize: 14 }}>Falha ao carregar os usuários.</p>
          <button type="button" className="panel-btn panel-btn--sm" onClick={() => void load()}>
            <RefreshCw size={14} aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      ) : (
        <div
          style={{
            border: '1px solid var(--panel-line)',
            borderRadius: 16,
            background: 'var(--panel-surface)',
            overflowX: 'auto',
          }}
        >
          <table className="users-table">
            <thead>
              <tr>
                <th scope="col">Usuário</th>
                <th scope="col">Login</th>
                <th scope="col">Função</th>
                <th scope="col">Status</th>
                <th scope="col">Desde</th>
                <th scope="col">Projetos</th>
                <th scope="col">
                  <span className="sr-only" style={{ position: 'absolute', clip: 'rect(0 0 0 0)' }}>
                    Ações
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((user) => {
                const isMe = user.id === me?.id;
                const lastAdmin = isLastActiveAdmin(user);
                return (
                  <tr key={user.id}>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                        <span className="panel-avatar" aria-hidden="true">
                          {initials(user.name)}
                        </span>
                        <strong style={{ color: 'var(--panel-text)' }}>
                          {user.name}
                          {isMe && (
                            <span style={{ color: 'var(--panel-text-faint)', fontWeight: 400 }}>
                              {' '}
                              (você)
                            </span>
                          )}
                        </strong>
                      </span>
                    </td>
                    <td>{user.email ?? '—'}</td>
                    <td>
                      <span className={roleChipClass(user.role)}>
                        {user.role === 'admin' && <ShieldCheck size={12} aria-hidden="true" />}
                        {user.role === 'client' && <Briefcase size={12} aria-hidden="true" />}
                        {PANEL_ROLE_LABELS[user.role]}
                      </span>
                      {user.role === 'client' && user.client_name && (
                        <span className="users-table__sub"><ClientLink id={user.client_id}>{user.client_name}</ClientLink></span>
                      )}
                    </td>
                    <td>
                      <span className={`role-chip${user.active ? '' : ' role-chip--inactive'}`}>
                        {user.active ? 'Ativo' : 'Inativo'}
                      </span>
                    </td>
                    <td data-label="Desde">{formatDate(user.created_at)}</td>
                    <td data-label="Projetos"
                      style={{ maxWidth: 220 }}
                      title={user.projectNames.join(', ') || undefined}
                    >
                      {user.projectNames.length === 0 ? (
                        '—'
                      ) : (
                        <span
                          style={{
                            display: 'block',
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: gestaoV2 ? 'normal' : 'nowrap',
                          }}
                        >
                          {user.projectNames.join(', ')}
                        </span>
                      )}
                    </td>
                    <td>
                      <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                        {/* Conta de cliente não troca de papel num clique: ela
                            existe para enxergar UM cliente, e virar equipe é
                            mudança de natureza (some o vínculo, abre a operação
                            inteira). Desative e crie a conta certa. */}
                        {user.role !== 'client' && (
                          <button
                            type="button"
                            className="panel-btn panel-btn--sm"
                            disabled={lastAdmin && user.role === 'admin'}
                            title={
                              lastAdmin
                                ? 'O último administrador ativo não pode ser rebaixado.'
                                : undefined
                            }
                            onClick={() =>
                              setConfirm({
                                user,
                                action: user.role === 'admin' ? 'demote' : 'promote',
                              })
                            }
                          >
                            {user.role === 'admin' ? 'Tornar equipe' : 'Tornar admin'}
                          </button>
                        )}
                        <button
                          type="button"
                          className={`panel-btn panel-btn--sm${
                            user.active ? ' panel-btn--danger' : ''
                          }`}
                          disabled={lastAdmin && user.active}
                          title={
                            lastAdmin
                              ? 'O último administrador ativo não pode ser desativado.'
                              : undefined
                          }
                          onClick={() =>
                            setConfirm({
                              user,
                              action: user.active ? 'deactivate' : 'activate',
                            })
                          }
                        >
                          {user.active ? 'Desativar' : 'Reativar'}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 30 }}>
                    Nenhum usuário encontrado com esses filtros.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {creating && (
        <CreateUserModal
          onClose={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            void load();
          }}
        />
      )}

      {confirm && (
        <PanelOverlay
          variant="modal"
          labelledBy="confirm-user-title"
          onClose={() => !busy && setConfirm(null)}
        >
          <div style={{ display: 'grid', gap: 16 }}>
            <h2 id="confirm-user-title">{CONFIRM_COPY[confirm.action].title}</h2>
            <p style={{ fontSize: 14.5, lineHeight: 1.55, color: 'var(--panel-text-dim)' }}>
              <strong style={{ color: 'var(--panel-text)' }}>{confirm.user.name}</strong> —{' '}
              {CONFIRM_COPY[confirm.action].body}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="panel-btn panel-btn--ghost"
                disabled={busy}
                onClick={() => setConfirm(null)}
              >
                Cancelar
              </button>
              <button
                type="button"
                className={`panel-btn${
                  confirm.action === 'deactivate' ? ' panel-btn--danger' : ' panel-btn--primary'
                }`}
                disabled={busy}
                onClick={() => void applyConfirm()}
              >
                {busy ? 'Aplicando…' : CONFIRM_COPY[confirm.action].cta}
              </button>
            </div>
          </div>
        </PanelOverlay>
      )}
    </div>
  );
}

function CreateUserModal({
  onClose,
  onCreated,
}: {
  onClose(): void;
  onCreated(): void;
}) {
  const { toast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [clients, setClients] = useState<ClientWithTotals[] | null>(null);
  const {
    register,
    handleSubmit,
    watch,
    formState: { isDirty, errors },
  } = useForm<CreateUserForm>({
    resolver: zodResolver(createUserSchema),
    defaultValues: { name: '', email: '', password: '', role: 'staff', clientId: '' },
  });

  const role = watch('role');

  // A lista de clientes só é buscada quando o papel exige — nenhum admin abre
  // este modal para criar cliente na maioria das vezes.
  useEffect(() => {
    if (role !== 'client' || clients !== null) return;
    fetchClients()
      .then(setClients)
      .catch(() => setClients([]));
  }, [role, clients]);

  const onSubmit = handleSubmit(async (values) => {
    setSubmitting(true);
    try {
      await usersService.createUser({
        ...values,
        clientId: values.role === 'client' ? values.clientId : undefined,
      });
      toast('success', `Usuário ${values.name} criado.`);
      onCreated();
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      toast('error', CREATE_USER_ERRORS[code] ?? 'Falha ao criar o usuário.');
    } finally {
      setSubmitting(false);
    }
  });

  const { requestClose, prompt } = useDraftClose(isDirty, submitting, onClose);
  return (
    <>
    <PanelOverlay variant={gestaoV2 ? 'drawer' : 'modal'} closeButton labelledBy="create-user-title" onClose={requestClose}>
      <form onSubmit={onSubmit} noValidate style={{ display: 'grid', gap: 18 }}>
        <div>
          <p className="panel-eyebrow" style={{ marginBottom: 8 }}>
            Criação segura no servidor
          </p>
          <h2 id="create-user-title">Novo usuário</h2>
        </div>

        <div className="panel-field">
          <label htmlFor="new-user-name">Nome *</label>
          <input id="new-user-name" className="panel-input" {...register('name')} />
          {errors.name && <p className="panel-field__error">{errors.name.message}</p>}
        </div>

        <div className="panel-field">
          <label htmlFor="new-user-email">Usuário *</label>
          <input
            id="new-user-email"
            type="text"
            autoComplete="username"
            className="panel-input"
            {...register('email')}
          />
          {errors.email && <p className="panel-field__error">{errors.email.message}</p>}
        </div>

        <div className="panel-field">
          <label htmlFor="new-user-password">Senha inicial *</label>
          <input
            id="new-user-password"
            type="password"
            autoComplete="new-password"
            className="panel-input"
            {...register('password')}
          />
          {errors.password && <p className="panel-field__error">{errors.password.message}</p>}
        </div>

        <div className="panel-field">
          <label htmlFor="new-user-role">Função</label>
          <select id="new-user-role" className="panel-select" {...register('role')}>
            <option value="staff">Equipe</option>
            <option value="admin">Administrador</option>
            <option value="client">Cliente</option>
          </select>
          <p className="panel-field__hint">
            {role === 'admin' && 'Acessa a área de Administração e gerencia usuários.'}
            {role === 'staff' && 'Vê a operação: board, diárias e os projetos atribuídos.'}
            {role === 'client' && 'Vê apenas a conta do cliente vinculado abaixo.'}
          </p>
        </div>

        {role === 'client' && (
          <div className="panel-field">
            <label htmlFor="new-user-client">Cliente vinculado *</label>
            <select id="new-user-client" className="panel-select" {...register('clientId')}>
              <option value="">
                {clients === null ? 'Carregando clientes…' : 'Selecione o cliente'}
              </option>
              {(clients ?? []).map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                </option>
              ))}
            </select>
            {errors.clientId && <p className="panel-field__error">{errors.clientId.message}</p>}
          </div>
        )}

        <div className="draft-actions" style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button type="button" className="panel-btn panel-btn--ghost" disabled={submitting} onClick={requestClose}>
            Cancelar
          </button>
          <button type="submit" className="panel-btn panel-btn--primary" disabled={submitting}>
            {submitting ? (
              <>
                <LoaderCircle
                  size={16}
                  aria-hidden="true"
                  style={{ animation: 'panel-spin 900ms linear infinite' }}
                />
                Criando…
              </>
            ) : (
              'Criar usuário'
            )}
          </button>
        </div>
      </form>
    </PanelOverlay>
    {prompt}
    </>
  );
}
