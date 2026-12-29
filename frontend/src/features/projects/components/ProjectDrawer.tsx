import { Link } from 'react-router-dom';
import { gestaoV2 } from '../../panel/gestao';
import { useCallback, useEffect, useState } from 'react';
import { Archive, CalendarDays, CheckCircle2, Copy, ExternalLink, Pencil, Plus, RotateCcw, UserPlus, X } from 'lucide-react';
import type { PostItColorKey, ProfileRow } from '../../../lib/supabase/database.types';
import type { BoardProject } from '../services/projectsService';
import * as service from '../services/projectsService';
import { PanelOverlay } from '../../panel/PanelOverlay';
import { useAuth } from '../../auth/AuthContext';
import { useToast } from '../../panel/ToastContext';
import { formatCurrencyFromCents, formatDate, formatDateTime, initials } from '../../panel/format';
import { COLUMN_LABELS } from '../hooks/useKanban';
import { POSTIT_COLOR_LABELS } from '../colors';
import { COMPANY_LABELS } from '../companies';
import { ProjectNotesSection } from './ProjectNotes';
import { ProjectActivityList } from './ProjectActivity';
import { ProjectPaymentPlanDrawer } from './ProjectPaymentPlanDrawer';
import { ProjectServicesSection, RecurringBillingDueDay } from './ProjectServicesSection';
import * as financeService from '../../finance/financeService';
import type { ClientRecurringBilling, ProjectFinance } from '../../finance/financeService';
import { subscribeRealtime } from '../../../lib/api/events';

interface ProjectDrawerProps {
  project: BoardProject;
  profiles: ProfileRow[];
  onClose(): void;
  onEdit(project: BoardProject): void;
  onChanged(): void;
}

/**
 * Drawer lateral de detalhes: informações, responsáveis, observações e
 * histórico em seções separadas. Admin edita/arquiva/reabre e gerencia
 * responsáveis; colaborador consulta e observa. O VALOR só aparece para
 * administradores.
 */
export function ProjectDrawer({
  project,
  profiles,
  onClose,
  onEdit,
  onChanged,
}: ProjectDrawerProps) {
  const { isAdmin, profile: me } = useAuth();
  const { toast } = useToast();
  const [busy, setBusy] = useState(false);
  const [addingUser, setAddingUser] = useState('');
  const [finance, setFinance] = useState<ProjectFinance | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const [activityRevision, setActivityRevision] = useState(0);
  const [lifecycleAction, setLifecycleAction] = useState<'finalize' | 'archive' | null>(null);
  const [serviceModalOpen, setServiceModalOpen] = useState(false);
  const [recurringBilling, setRecurringBilling] = useState<ClientRecurringBilling | null>(null);

  const loadFinance = useCallback(async () => {
    if (!isAdmin) return;
    try { setFinance(await financeService.fetchProjectFinance(project.id)); }
    catch { setFinance(null); }
  }, [isAdmin, project.id]);
  useEffect(() => { void loadFinance(); }, [loadFinance]);
  useEffect(() => subscribeRealtime(
    ['project_subscriptions', 'project_payments', 'subscription_payments', 'asaas_checkout_sessions', 'client_services'],
    () => { void loadFinance(); setActivityRevision((value) => value + 1); },
  ), [loadFinance]);

  const creatorName =
    profiles.find((p) => p.id === project.created_by)?.name ?? 'Desconhecido';
  const assigneeProfiles = project.assignees
    .map((a) => profiles.find((p) => p.id === a.user_id))
    .filter((p): p is ProfileRow => Boolean(p));
  const availableToAdd = profiles.filter(
    (p) => p.active && !project.assignees.some((a) => a.user_id === p.id),
  );

  const reopen = async () => {
    setBusy(true);
    try {
      await service.moveProject(project.id, 'em_andamento', 0);
      toast('success', `Projeto "${project.name}" reaberto em Em andamento.`);
      onChanged();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao reabrir.');
    } finally {
      setBusy(false);
    }
  };

  const hasLiveSubscription = Boolean(
    (finance?.subscription?.asaas_subscription_id || finance?.subscription?.app_managed)
    && !['inactive', 'cancelled'].includes(finance.subscription.status),
  );

  const changeLifecycle = async (
    action: 'finalize' | 'archive',
    subscriptionAction?: service.ProjectSubscriptionLifecycleAction,
  ) => {
    setBusy(true);
    try {
      const finalizeResult = action === 'finalize'
        ? await service.finalizeProject(project.id, subscriptionAction)
        : null;
      const archiveResult = action === 'finalize'
        ? null
        : await service.archiveProject(project.id, subscriptionAction);
      const checkoutIssue: Record<string, string> = {
        'descricao-mensalidade-obrigatoria': 'preencha a descrição da mensalidade no projeto',
        'asaas-nao-configurado': 'o Asaas não está configurado',
        'cliente-obrigatorio': 'o projeto não tem cliente vinculado',
        'cpf-cnpj-obrigatorio': 'o cliente está sem CPF/CNPJ',
      };
      toast(finalizeResult?.checkoutIssue ? 'error' : 'success', action === 'finalize'
        ? finalizeResult?.checkoutIssue
          ? `Projeto entregue. Para gerar o link da mensalidade, ${checkoutIssue[finalizeResult.checkoutIssue] ?? finalizeResult.checkoutIssue}.`
          : finalizeResult?.checkoutSessionId
            ? `Projeto "${project.name}" entregue. O Checkout da hospedagem está sendo preparado.`
            : `Projeto "${project.name}" entregue.`
        : archiveResult?.cleanupPending
          ? `Arquivamento de "${project.name}" iniciado. O projeto continua visível até o Asaas confirmar os cancelamentos.`
          : `Projeto "${project.name}" arquivado.`);
      setLifecycleAction(null);
      onChanged();
      onClose();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : `Falha ao ${action === 'finalize' ? 'finalizar' : 'arquivar'}.`);
    } finally {
      setBusy(false);
    }
  };

  const createMonthlyLink = async () => {
    setBusy(true);
    try {
      const link = await financeService.createSubscriptionLink(project.id);
      await navigator.clipboard.writeText(link.url);
      toast('success', 'Link da mensalidade copiado.');
      await loadFinance();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao criar o link da mensalidade.');
    } finally { setBusy(false); }
  };

  const cancelHostingCheckout = async () => {
    const reason = (window.prompt('Por que este Checkout será cancelado?') ?? '').trim();
    if (reason.length < 3) return;
    setBusy(true);
    try {
      await financeService.cancelHostingCheckout(project.id, reason);
      toast('success', 'Checkout da hospedagem cancelado.');
      await loadFinance();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao cancelar o Checkout.');
    } finally {
      setBusy(false);
    }
  };

  const copyCheckoutLink = async () => {
    const url = finance?.hostingCheckout?.checkout_url;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast('success', 'Link do Checkout copiado.');
    } catch {
      toast('error', 'Não foi possível copiar o link. Abra o Checkout e copie pela barra do navegador.');
    }
  };

  const storedRecurringDueDay = finance?.subscription?.due_day ?? project.due_day;
  const displayedRecurringBilling = recurringBilling ?? (storedRecurringDueDay
    ? { dueDay: storedRecurringDueDay, billingType: 'CREDIT_CARD' as const }
    : null);
  const canCreateMonthlyLink = Boolean(project.finalized_at && finance?.subscription
    && !finance.subscriptionLink && !finance.subscription.asaas_subscription_id
    && ['inactive', 'draft'].includes(finance.subscription.status)
    && finance.subscription.service_name?.trim()
    && (!finance.hostingCheckout
      || ['failed', 'cancelled', 'expired'].includes(finance.hostingCheckout.status)));

  const requestLifecycle = (action: 'finalize' | 'archive') => {
    if (hasLiveSubscription) setLifecycleAction(action);
    else void changeLifecycle(action);
  };

  const reopenFromHistory = async () => {
    setBusy(true);
    try {
      await service.reopenProject(project.id);
      toast('success', `Projeto "${project.name}" reaberto no board.`);
      onChanged();
      onClose();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao reabrir.');
    } finally {
      setBusy(false);
    }
  };

  const addAssignee = async () => {
    if (!addingUser || !me) return;
    setBusy(true);
    try {
      await service.addAssignee(project.id, addingUser, me.id);
      toast('success', 'Responsável adicionado e notificado.');
      setAddingUser('');
      onChanged();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao adicionar responsável.');
    } finally {
      setBusy(false);
    }
  };

  const removeAssignee = async (userId: string) => {
    setBusy(true);
    try {
      await service.removeAssignee(project.id, userId);
      onChanged();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao remover responsável.');
    } finally {
      setBusy(false);
    }
  };

  if (planOpen) {
    return <ProjectPaymentPlanDrawer project={project} onBack={() => setPlanOpen(false)} onClose={onClose}
      onSaved={() => { void loadFinance(); setActivityRevision((value) => value + 1); onChanged(); }} />;
  }

  return <>
    <PanelOverlay variant="drawer" labelledBy="project-drawer-title" suspended={serviceModalOpen} onClose={onClose}>
      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <span
          data-postit-color={project.color_key satisfies PostItColorKey}
          aria-hidden="true"
          style={{
            flex: 'none',
            width: 18,
            height: 18,
            marginTop: 6,
            borderRadius: 4,
            background: 'linear-gradient(160deg, var(--postit-bg-a), var(--postit-bg-b))',
            border: '1px solid var(--postit-edge)',
            boxShadow: '0 0 12px var(--postit-glow)',
          }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className="panel-eyebrow" style={{ marginBottom: 6 }}>
            {COMPANY_LABELS[project.company]} · {COLUMN_LABELS[project.status]} ·{' '}
            {POSTIT_COLOR_LABELS[project.color_key]}
          </p>
          <h2 id="project-drawer-title" style={{ wordBreak: 'break-word' }}>
            {project.name}
          </h2>
        </div>
        <button
          type="button"
          className="panel-iconbtn"
          aria-label="Fechar detalhes do projeto"
          onClick={onClose}
        >
          <X size={19} aria-hidden="true" />
        </button>
      </header>

      {project.archive_requested_at && (
        <p className="finance-warning" role="status">
          {project.financial_cleanup_status === 'attention'
            ? `Arquivamento requer atenção: ${project.financial_cleanup_error ?? 'há uma operação financeira pendente de revisão.'}`
            : 'Arquivamento em andamento. O projeto só sairá do painel depois que o Asaas confirmar o encerramento das cobranças abertas.'}
        </p>
      )}

      {isAdmin && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button
            type="button"
            className="panel-btn panel-btn--sm"
            onClick={() => onEdit(project)}
          >
            <Pencil size={14} aria-hidden="true" />
            Editar
          </button>
          {project.status === 'finalizado' && !project.finalized_at && (
            <button
              type="button"
              className="panel-btn panel-btn--sm"
              disabled={busy}
              onClick={() => void reopen()}
            >
              <RotateCcw size={14} aria-hidden="true" />
              Reabrir coluna
            </button>
          )}
          {!project.finalized_at ? (
            <button
              type="button"
              className="panel-btn panel-btn--sm"
              disabled={busy}
              onClick={() => requestLifecycle('finalize')}
            >
              <CheckCircle2 size={14} aria-hidden="true" />
              Marcar como entregue
            </button>
          ) : (
            <button
              type="button"
              className="panel-btn panel-btn--sm"
              disabled={busy}
              onClick={() => void reopenFromHistory()}
            >
              <RotateCcw size={14} aria-hidden="true" />
              Reabrir do histórico
            </button>
          )}
          {!project.archived_at && (
            <button
              type="button"
              className="panel-btn panel-btn--ghost panel-btn--sm"
              disabled={busy || Boolean(project.archive_requested_at)}
              onClick={() => requestLifecycle('archive')}
            >
              <Archive size={14} aria-hidden="true" />
              {project.archive_requested_at ? 'Arquivando…' : 'Arquivar'}
            </button>
          )}
        </div>
      )}

      {gestaoV2 && isAdmin && project.client_id && !project.archived_at &&
        <Link className="panel-btn" to={'/painel/entregas?projeto=' + project.id}>Preparar entrega</Link>}
      <section className="panel-drawer__section" aria-labelledby="drawer-info">
        <h3 id="drawer-info" className="panel-eyebrow">
          Informações
        </h3>
        {project.description ? (
          <p style={{ fontSize: 14.5, lineHeight: 1.6, color: 'var(--panel-text)' }}>
            {project.description}
          </p>
        ) : (
          <p style={{ fontSize: 13.5, color: 'var(--panel-text-faint)' }}>Sem descrição.</p>
        )}
        <dl
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
            gap: 14,
            fontSize: 14,
          }}
        >
          <div style={{ gridColumn: '1 / -1' }}>
            <span className="panel-eyebrow" style={{ fontSize: 10 }}>Dados principais</span>
          </div>
          {isAdmin && (
            <div>
              <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>
                Valor
              </dt>
              <dd className="project-drawer__value">
                <strong>{formatCurrencyFromCents(project.value_cents)}</strong>
                <button type="button" className="project-drawer__split" aria-label="Dividir valor em etapas" title="Dividir valor em etapas" onClick={() => setPlanOpen(true)}><Plus size={14} /></button>
              </dd>
            </div>
          )}
          {isAdmin && (
            <div>
              <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>Hospedagem mensal</dt>
              <dd><strong>{finance?.subscription ? formatCurrencyFromCents(finance.subscription.amount_cents) : 'Não configurada'}</strong></dd>
            </div>
          )}
          <div>
            <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>
              Cliente
            </dt>
            <dd>{project.client_name || '—'}</dd>
          </div>
          {project.client_phone && (
            <div>
              <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>
                Telefone
              </dt>
              <dd>{project.client_phone}</dd>
            </div>
          )}
          {project.client_email && (
            <div>
              <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>
                E-mail
              </dt>
              <dd style={{ wordBreak: 'break-all' }}>{project.client_email}</dd>
            </div>
          )}
          {isAdmin && finance?.project.cpf_cnpj && (
            <div>
              <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>
                CPF/CNPJ
              </dt>
              <dd>{finance.project.cpf_cnpj}</dd>
            </div>
          )}
          <div>
            <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>
              {project.finalized_at ? 'Entregue em' : 'Previsão de entrega'}
            </dt>
            <dd style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <CalendarDays size={14} aria-hidden="true" />
              {formatDate(project.finalized_at ?? project.due_date)}
            </dd>
          </div>
          <div>
            <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>
              Criado por
            </dt>
            <dd>{creatorName}</dd>
          </div>
          <div>
            <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>
              Criado em
            </dt>
            <dd>{formatDateTime(project.created_at)}</dd>
          </div>
          {isAdmin && finance?.subscription && <>
            <div style={{ textAlign: 'left' }}>
              <dt className="panel-eyebrow" style={{ fontSize: 9.5, marginBottom: 4 }}>Previsão de vencimento</dt>
              <dd style={{ textAlign: 'left' }}>{finance.subscription.delivery_triggered_at
                ? formatDate(finance.subscription.first_due_date ?? finance.subscription.next_due_date)
                : 'Disponível após a entrega'}</dd>
            </div>
            <RecurringBillingDueDay billing={displayedRecurringBilling} />
          </>}
        </dl>
        {isAdmin && finance?.subscription && (finance.subscriptionLink || canCreateMonthlyLink || !finance.subscription.service_name?.trim() || finance.hostingCheckout?.checkout_url || finance.hostingCheckout?.sync_error) && <div className="project-drawer__subscription">
          {!finance.subscription.service_name?.trim() && !finance.subscriptionLink && <div>
            <small>Descreva a mensalidade antes de gerar o link para o cliente.</small>
            <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
              onClick={() => onEdit(project)}><Pencil size={14} /> Preencher descrição</button>
          </div>}
          {finance.subscriptionLink && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <a className="panel-btn panel-btn--sm" href={finance.subscriptionLink.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Abrir link TENKA</a>
            <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
              onClick={() => void navigator.clipboard.writeText(finance.subscriptionLink!.url).then(
                () => toast('success', 'Link da mensalidade copiado.'),
                () => toast('error', 'Não foi possível copiar o link.'),
              )}><Copy size={14} /> Copiar link</button>
          </div>}
          {canCreateMonthlyLink && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
            disabled={busy} onClick={() => void createMonthlyLink()}>Criar e copiar link da mensalidade</button>}
          {finance.hostingCheckout?.checkout_url && ['active', 'paid'].includes(finance.hostingCheckout.status) && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <a className="panel-btn panel-btn--sm" href={finance.hostingCheckout.checkout_url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Abrir Checkout</a>
            <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" onClick={() => void copyCheckoutLink()}><Copy size={14} /> Copiar link</button>
            {finance.hostingCheckout.status === 'active' && <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" disabled={busy} onClick={() => void cancelHostingCheckout()}><X size={14} /> Cancelar Checkout</button>}
          </div>}
          {finance.hostingCheckout?.sync_error && <small className="panel-field__error">{finance.hostingCheckout.sync_error}</small>}
        </div>}
      </section>

      {isAdmin && <ProjectServicesSection projectId={project.id} reloadKey={activityRevision}
        fallbackBilling={displayedRecurringBilling} onModalVisibilityChange={setServiceModalOpen}
        onBillingChange={setRecurringBilling} />}

      <section className="panel-drawer__section" aria-labelledby="drawer-assignees">
        <h3 id="drawer-assignees" className="panel-eyebrow">
          Responsáveis
        </h3>
        {assigneeProfiles.length === 0 ? (
          <p style={{ fontSize: 13.5, color: 'var(--panel-text-faint)' }}>
            Nenhum responsável atribuído.
          </p>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {assigneeProfiles.map((p) => (
              <span key={p.id} className="assignee-chip">
                <span className="panel-avatar" aria-hidden="true">
                  {initials(p.name)}
                </span>
                {p.name}
                {isAdmin && (
                  <button
                    type="button"
                    className="panel-iconbtn"
                    style={{ width: 22, height: 22 }}
                    aria-label={`Remover ${p.name} dos responsáveis`}
                    disabled={busy}
                    onClick={() => void removeAssignee(p.id)}
                  >
                    <X size={12} aria-hidden="true" />
                  </button>
                )}
              </span>
            ))}
          </div>
        )}
        {isAdmin && availableToAdd.length > 0 && (
          <div style={{ display: 'flex', gap: 8 }}>
            <select
              className="panel-select"
              aria-label="Escolher usuário para adicionar como responsável"
              value={addingUser}
              onChange={(event) => setAddingUser(event.target.value)}
              style={{ flex: 1 }}
            >
              <option value="">Adicionar responsável…</option>
              {availableToAdd.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="panel-btn panel-btn--sm"
              style={{ minHeight: 44 }}
              disabled={!addingUser || busy}
              onClick={() => void addAssignee()}
            >
              <UserPlus size={15} aria-hidden="true" />
              Adicionar
            </button>
          </div>
        )}
      </section>

      <section className="panel-drawer__section" aria-labelledby="drawer-notes">
        <h3 id="drawer-notes" className="panel-eyebrow">
          Observações
        </h3>
        <ProjectNotesSection project={project} profiles={profiles} />
      </section>

      <section className="panel-drawer__section" aria-labelledby="drawer-activity">
        <h3 id="drawer-activity" className="panel-eyebrow">
          Histórico de atividades
        </h3>
        <ProjectActivityList projectId={project.id} profiles={profiles} revision={activityRevision} />
      </section>
    </PanelOverlay>
    {lifecycleAction && <PanelOverlay
      variant="modal"
      labelledBy="project-lifecycle-title"
      onClose={() => !busy && setLifecycleAction(null)}
    >
      <div className="project-lifecycle">
        <div>
          <p className="panel-eyebrow">Assinatura ativa</p>
          <h2 id="project-lifecycle-title">
            O que fazer com a mensalidade ao {lifecycleAction === 'finalize' ? 'finalizar' : 'arquivar'}?
          </h2>
          <p>A decisão afeta somente as cobranças recorrentes. Os pagamentos já registrados continuam no histórico.</p>
        </div>
        {lifecycleAction === 'finalize' && <button type="button" className="project-lifecycle__choice" disabled={busy}
          onClick={() => void changeLifecycle(lifecycleAction, 'keep')}>
          <strong>Manter ativa</strong><span>A assinatura continua gerando as próximas mensalidades.</span>
        </button>}
        <button type="button" className="project-lifecycle__choice" disabled={busy}
          onClick={() => void changeLifecycle(lifecycleAction, 'pause')}>
          <strong>Pausar</strong><span>Interrompe cobranças futuras. Ao arquivar, cobranças já emitidas e abertas também são canceladas.</span>
        </button>
        <button type="button" className="project-lifecycle__choice is-danger" disabled={busy}
          onClick={() => void changeLifecycle(lifecycleAction, 'cancel')}>
          <strong>Cancelar</strong><span>Encerra a assinatura e cancela cobranças ainda abertas; pagamentos recebidos são preservados.</span>
        </button>
        <div className="subscription-confirm__actions">
          <button type="button" className="panel-btn panel-btn--ghost" disabled={busy}
            onClick={() => setLifecycleAction(null)}>Voltar</button>
        </div>
      </div>
    </PanelOverlay>}
  </>;
}

/** Drawer enxuto aberto pela bolinha OBS: somente as observações. */
export function ProjectNotesDrawer({
  project,
  profiles,
  onClose,
}: {
  project: BoardProject;
  profiles: ProfileRow[];
  onClose(): void;
}) {
  return (
    <PanelOverlay variant="drawer" labelledBy="notes-drawer-title" onClose={onClose}>
      <header style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p className="panel-eyebrow" style={{ marginBottom: 6 }}>
            Observações
          </p>
          <h2 id="notes-drawer-title" style={{ wordBreak: 'break-word' }}>
            {project.name}
          </h2>
        </div>
        <button
          type="button"
          className="panel-iconbtn"
          aria-label="Fechar observações"
          onClick={onClose}
        >
          <X size={19} aria-hidden="true" />
        </button>
      </header>
      <ProjectNotesSection project={project} profiles={profiles} />
    </PanelOverlay>
  );
}
