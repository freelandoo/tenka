import { monthComposition, monthStatus, monthTotal, type MonthItem } from './monthComposition';
import { RecurringItemsBreakdown } from './RecurringItemsBreakdown';
import { MonthlyLinkActions } from './MonthlyLinkActions';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Banknote, ChevronDown, Copy, ExternalLink, LoaderCircle, ShieldCheck, ShieldOff, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { BoardProject } from '../services/projectsService';
import type { SubscriptionPaymentRow } from '../../../lib/supabase/database.types';
import { cents, formatCurrencyFromCents } from '../../panel/format';
import {
  fetchSubscriptionPayments,
  registerSubscriptionPaymentOutside,
  registerSubscriptionPaymentManual,
  cancelSubscriptionPayment,
} from '../services/projectsService';
import { useToast } from '../../panel/ToastContext';
import { subscribeRealtime } from '../../../lib/api/events';
import { PanelOverlay } from '../../panel/PanelOverlay';
import { SubscriptionMethodChange } from '../../finance/SubscriptionMethodChange';
import { ConfirmDialog } from '../../panel/ConfirmDialog';
import * as financeService from '../../finance/financeService';
import {
  type CardAuthorizationSummary,
  type ClientServiceLite,
  type ProjectFinance,
} from '../../finance/financeService';

interface SubscriptionListProps {
  /** TODOS os projetos não-arquivados — board e histórico. */
  projects: BoardProject[];
  /** Ligar/desligar recorrência é decisão de admin, como no Extrato. */
  isAdmin: boolean;
  /** Competência financeira selecionada na Carteira, no formato YYYY-MM. */
  competence: string;
  competenceLabel: string;
  services?: ClientServiceLite[];
  servicesError?: boolean;
  onChanged(): void;
  onOpenProject?(project: BoardProject): void;
  onEditSubscription?(project: BoardProject): void;
}

const PAYMENT_STATUS: Record<SubscriptionPaymentRow['status'], string> = {
  pending: 'Pendente',
  confirmed: 'Confirmado',
  received: 'Recebido',
  overdue: 'Em atraso',
  cancelled: 'Cancelado',
  refunded: 'Estornado',
  chargeback: 'Chargeback',
  failed: 'Recusado',
  legacy_paid: 'Pago manual',
  refund_requested: 'Estorno solicitado',
  dunning: 'Em recuperação',
  awaiting_risk_analysis: 'Em análise de risco',
};

function localIsoDate(): string {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function monthlyDueDate(month: string, dueDay: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return '';
  const year = Number(match[1]);
  const monthNumber = Number(match[2]);
  const day = Math.min(dueDay, daysInMonth(year, monthNumber));
  return `${match[1]}-${match[2]}-${String(day).padStart(2, '0')}`;
}

function followingMonthlyDueDate(dueDate: string, dueDay: number): string {
  const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(dueDate);
  if (!match) return '';
  let year = Number(match[1]);
  let month = Number(match[2]) + 1;
  if (month === 13) {
    year += 1;
    month = 1;
  }
  return monthlyDueDate(`${year}-${String(month).padStart(2, '0')}`, dueDay);
}

function nextAvailableMonthlyDueDate(dueDate: string, dueDay: number, minDate: string): string {
  let next = dueDate;
  for (let i = 0; i < 36 && next && next < minDate; i += 1) {
    next = followingMonthlyDueDate(next, dueDay);
  }
  return next;
}

function formatDateLabel(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return iso;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

/**
 * Mensalidades — todas as recorrências cadastradas, num lugar só.
 *
 * Por que existe: a mensalidade mora no PROJETO, e o Extrato só mostra os
 * projetos entregues no mês selecionado. Uma recorrência de um projeto entregue
 * em março ficava invisível em agosto — para conferir as sete ativas era
 * preciso passear pelas abas de mês. Esta seção ignora o mês de propósito: ela
 * responde "o que entra todo mês, independente de quando o projeto foi
 * entregue", que é a mesma pergunta do card "Mensalidade ativa acumulada".
 *
 * Desligada continua na lista, cinza e fora da soma — é receita parada, não
 * lixo, e é daqui que se religa. Não há excluir: a mensalidade é um campo do
 * projeto, então zerar o valor é edição do projeto, não desta lista.
 */
export function SubscriptionList({
  projects,
  isAdmin,
  competence,
  competenceLabel,
  services = [],
  servicesError = false,
  onChanged,
  onOpenProject,
  onEditSubscription,
}: SubscriptionListProps) {
  const { toast } = useToast();
  const [busyPaymentId, setBusyPaymentId] = useState<string | null>(null);
  const [confirmingReceipt, setConfirmingReceipt] = useState<
    | { kind: 'asaas'; project: BoardProject; payment: SubscriptionPaymentRow }
    | { kind: 'manual'; project: BoardProject }
    | null
  >(null);
  const [confirmingCancel, setConfirmingCancel] = useState<
    { project: BoardProject; payment: SubscriptionPaymentRow } | null
  >(null);
  const [payments, setPayments] = useState<SubscriptionPaymentRow[]>([]);
  const [paymentsLoading, setPaymentsLoading] = useState(true);
  const [paymentsError, setPaymentsError] = useState(false);
  const [manageProject, setManageProject] = useState<BoardProject | null>(null);
  const [manageFinance, setManageFinance] = useState<ProjectFinance | null>(null);
  const [manageLoading, setManageLoading] = useState(false);
  const [manageBusy, setManageBusy] = useState(false);
  const [activationDueDate, setActivationDueDate] = useState('');
  const [expandedProjects, setExpandedProjects] = useState<Set<string>>(new Set());
  const [authorizationByClient, setAuthorizationByClient] = useState<Record<string, CardAuthorizationSummary | 'error'>>({});
  const [authorizationLoading, setAuthorizationLoading] = useState(true);
  const paymentsRequest = useRef(0);
  const authorizationRequest = useRef(0);
  const currentCompetence = useRef(competence);
  currentCompetence.current = competence;

  const loadPayments = useCallback(async () => {
    const request = ++paymentsRequest.current;
    setPaymentsLoading(true);
    try {
      const rows = await fetchSubscriptionPayments(competence);
      if (request !== paymentsRequest.current) return;
      setPayments(rows);
      setPaymentsError(false);
    } catch {
      if (request !== paymentsRequest.current) return;
      setPaymentsError(true);
    } finally {
      if (request === paymentsRequest.current) setPaymentsLoading(false);
    }
  }, [competence]);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  // Link do mês aberto de cada projeto (só admin): fica ao lado do Ativa.
  const [monthlyLinks, setMonthlyLinks] = useState<Record<string, financeService.MonthlyLink>>({});
  const loadMonthlyLinks = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const links = await financeService.fetchMonthlyLinks();
      setMonthlyLinks(Object.fromEntries(links.map((link) => [link.project_id, link])));
    } catch { /* sem os links, a lista segue funcionando */ }
  }, [isAdmin]);
  useEffect(() => { void loadMonthlyLinks(); }, [loadMonthlyLinks, payments]);
  useEffect(
    () => subscribeRealtime(['subscription_payments'], () => void loadPayments()),
    [loadPayments],
  );
  useEffect(() => {
    const subscription = manageFinance?.subscription;
    setActivationDueDate(subscription && subscription.status !== 'active'
      ? subscription.next_due_date
      : '');
  }, [
    manageFinance?.subscription?.id,
    manageFinance?.subscription?.next_due_date,
    manageFinance?.subscription?.status,
  ]);

  const activeInCompetence = (p: BoardProject) => {
    if (!p.subscription_active) return false;
    const firstMonth = p.subscription_first_due_date?.slice(0, 7);
    if (!firstMonth || competence >= firstMonth) return true;
    // Um registro anterior pode representar um recebimento histórico legítimo.
    return payments.some((payment) => payment.project_id === p.id
      && payment.competence.slice(0, 7) === competence
      && payment.status !== 'cancelled');
  };

  const servicesByProject = useMemo(() => {
    const grouped = new Map<string, ClientServiceLite[]>();
    // Todos os serviços do projeto: o que não vence no mês aparece na composição sem somar.
    for (const service of services) {
      const current = grouped.get(service.project_id) ?? [];
      current.push(service);
      grouped.set(service.project_id, current);
    }
    return grouped;
  }, [services, competence]);

  /** O que o projeto tem nesta competência: lançado vale mais que o previsto. */
  const compositionFor = (project: BoardProject) => monthComposition({
    competence,
    monthlyFeeCents: cents(project.monthly_fee_cents),
    monthlyActive: activeInCompetence(project),
    monthlyName: 'Hospedagem mensal',
    services: servicesByProject.get(project.id) ?? [],
    payments: payments.filter((payment) => payment.project_id === project.id),
  });
  const expectedAmount = (project: BoardProject) => monthTotal(compositionFor(project));

  // Projetos com mensalidade ou serviço previsto; maior valor esperado primeiro.
  const linhas = useMemo(
    () =>
      projects
        .filter((p) => cents(p.monthly_fee_cents) > 0 || servicesByProject.has(p.id)
          || payments.some((payment) => payment.project_id === p.id))
        .sort(
          (a, b) =>
            Number(expectedAmount(b) > 0) - Number(expectedAmount(a) > 0)
            || expectedAmount(b) - expectedAmount(a),
        ),
    [projects, competence, payments, servicesByProject],
  );

  const authorizationProjects = useMemo(() => {
    const unique = new Map<string, BoardProject>();
    for (const project of projects) {
      if (cents(project.monthly_fee_cents) <= 0) continue;
      if (project.client_id && !unique.has(project.client_id)) unique.set(project.client_id, project);
    }
    return [...unique.entries()];
  }, [projects]);

  const loadAuthorizations = useCallback(async () => {
    const request = ++authorizationRequest.current;
    setAuthorizationLoading(true);
    const entries = await Promise.all(authorizationProjects.map(async ([clientId, project]) => {
      try {
        const summary = await financeService.fetchProjectCardAuthorization(project.id);
        return [clientId, summary] as const;
      } catch {
        return [clientId, 'error'] as const;
      }
    }));
    if (request !== authorizationRequest.current) return;
    setAuthorizationByClient(Object.fromEntries(entries));
    setAuthorizationLoading(false);
  }, [authorizationProjects]);

  useEffect(() => { void loadAuthorizations(); }, [loadAuthorizations]);

  const { total, ativas, parada } = useMemo(() => {
    let total = 0;
    let ativas = 0;
    let parada = 0;
    for (const p of linhas) {
      const amount = expectedAmount(p);
      if (amount > 0) {
        total += amount;
        ativas += 1;
      } else {
        parada += cents(p.monthly_fee_cents);
      }
    }
    return { total, ativas, parada };
  }, [linhas, competence, payments, servicesByProject]);

  const paymentsByProject = useMemo(
    () => {
      const grouped = new Map<string, SubscriptionPaymentRow[]>();
      for (const payment of payments) {
        const rows = grouped.get(payment.project_id) ?? [];
        rows.push(payment);
        grouped.set(payment.project_id, rows);
      }
      return grouped;
    },
    [payments],
  );

  const registerOutside = async (payment: SubscriptionPaymentRow, paymentDate: string) => {
    setBusyPaymentId(payment.id);
    try {
      await registerSubscriptionPaymentOutside(payment.id, paymentDate);
      toast('success', 'Pagamento registrado no Asaas. Aguardando confirmação pelo webhook.');
      setConfirmingReceipt(null);
      if (currentCompetence.current === competence) await loadPayments();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao registrar o pagamento no Asaas.');
    } finally {
      setBusyPaymentId(null);
    }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast('success', 'Link da cobrança copiado.');
    } catch {
      toast('error', 'Não foi possível copiar o link da cobrança.');
    }
  };

  /** Ícone ao lado do Ativa: gera o link do próximo vencimento na hora e já copia. */
  const generateLink = async (project: BoardProject) => {
    setBusyPaymentId(project.id);
    try {
      const link = await financeService.generateMonthlyLink(project.id);
      setMonthlyLinks((current) => ({ ...current, [project.id]: link }));
      await copyLink(link.url);
    } catch (error) {
      toast('error', error instanceof Error && error.message === 'nada-a-cobrar'
        ? 'Nada a cobrar agora para este projeto.' : 'Não foi possível gerar o link do mês.');
    } finally { setBusyPaymentId(null); }
  };

  const markLinkSent = async (linkId: string) => {
    try {
      await financeService.markClientLinkSent(linkId);
      toast('success', 'Marcado como enviado.');
      await loadMonthlyLinks();
    } catch {
      toast('error', 'Não foi possível marcar como enviado.');
    }
  };

  const createMonthlyLink = async () => {
    if (!manageProject) return;
    setManageBusy(true);
    try {
      const link = await financeService.createSubscriptionLink(manageProject.id);
      await copyLink(link.url);
      setManageFinance(await financeService.fetchProjectFinance(manageProject.id));
      onChanged();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao criar o link da mensalidade.');
    } finally { setManageBusy(false); }
  };

  const cancelMonthlyCard = async () => {
    if (!manageProject) return;
    const confirmed = window.prompt(`Digite ${manageProject.name} para cancelar a cobrança automática no cartão.`);
    if (confirmed !== manageProject.name) return;
    setManageBusy(true);
    try {
      await financeService.cancelSubscription(manageProject.id, confirmed);
      toast('success', 'Cobrança automática cancelada.');
      setManageFinance(await financeService.fetchProjectFinance(manageProject.id));
      onChanged();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao cancelar a mensalidade.');
    } finally { setManageBusy(false); }
  };

  const toggleMonthlyPix = async (activate: boolean) => {
    if (!manageProject) return;
    setManageBusy(true);
    try {
      await financeService.subscriptionAction(manageProject.id, activate ? 'reactivate' : 'pause');
      toast('success', activate ? 'Próximas mensalidades reativadas.' : 'Próximas mensalidades pausadas.');
      setManageFinance(await financeService.fetchProjectFinance(manageProject.id));
      onChanged();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao alterar a mensalidade.');
    } finally { setManageBusy(false); }
  };

  const copyAuthorizationLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast('success', 'Link de autorização copiado.');
    } catch {
      toast('error', 'Não foi possível copiar o link de autorização.');
    }
  };

  const registerManual = async (project: BoardProject, paymentDate: string, notes: string) => {
    setBusyPaymentId(project.id);
    try {
      await registerSubscriptionPaymentManual(project.id, competence, paymentDate, notes);
      toast('success', 'Pagamento recebido registrado na Tenka. Nenhuma cobrança do Asaas foi alterada.');
      setConfirmingReceipt(null);
      await loadPayments();
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      const friendly: Record<string, string> = {
        'mensalidade-ja-paga':
          `Esta mensalidade já consta como paga em ${competenceLabel}. Se o recebimento for de outro mês, selecione a competência correta na Carteira.`,
        'mensalidade-nao-configurada': 'Este projeto não tem mensalidade configurada.',
        'cobranca-mensal-sincronizada-deve-ser-registrada-no-asaas':
          'Esta competência tem cobrança no Asaas. Use o botão da cobrança emitida.',
        'mensalidade-cartao-automatico':
          'Esta mensalidade está no cartão automático. Cancele a recorrência antes de registrar um pagamento por fora.',
      };
      toast('error', friendly[code] ?? (code || 'Falha ao registrar o pagamento recebido.'));
    } finally {
      setBusyPaymentId(null);
    }
  };

  const cancelCharge = async (payment: SubscriptionPaymentRow, reason: string) => {
    setBusyPaymentId(payment.id);
    try {
      await cancelSubscriptionPayment(payment.id, reason);
      toast('success', 'Cancelamento da cobrança mensal enviado ao Asaas.');
      setConfirmingCancel(null);
      await loadPayments();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao cancelar a cobrança mensal.');
    } finally { setBusyPaymentId(null); }
  };

  /**
   * Ativar/pausar um item da composição sem mexer nos outros. Mensalidade entra
   * em "só acompanhamento"; se já é cobrada pelo provedor, abre a gestão dela.
   */
  const toggleRecurringItem = async (project: BoardProject, item: MonthItem) => {
    setBusyPaymentId(project.id);
    try {
      if (item.kind === 'service' && item.serviceId) {
        await financeService.transitionProjectService(item.serviceId, item.active ? 'pause' : 'reactivate');
        toast('success', `${item.name} ${item.active ? 'pausado' : 'reativado'}.`);
      } else {
        await financeService.setSubscriptionTracking(project.id, !item.active);
        void loadMonthlyLinks();
        toast('success', item.active ? 'Mensalidade pausada.' : 'Mensalidade ativa. Link do mês pronto ao lado.');
      }
      onChanged();
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      // Cobrada pelo provedor ou ainda sem cadastro de mensalidade: segue pela gestão completa.
      if (code === 'mensalidade-gerenciada' || code === 'sem-mensalidade') void openSubscriptionManagement(project);
      else if (code === 'descricao-obrigatoria') onEditSubscription?.(project);
      else toast('error', 'Não foi possível alterar este item.');
    } finally { setBusyPaymentId(null); }
  };

  const openSubscriptionManagement = async (project: BoardProject) => {
    setManageProject(project);
    setManageFinance(null);
    setManageLoading(true);
    try {
      const detail = await financeService.fetchProjectFinance(project.id);
      if (detail.subscription && detail.subscription.status !== 'active' && !detail.subscription.service_name?.trim()
        && !detail.storeSubscriptions?.length
        && onEditSubscription) {
        setManageProject(null);
        onEditSubscription(project);
        return;
      }
      setManageFinance(detail);
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao consultar a mensalidade.');
      setManageProject(null);
    } finally {
      setManageLoading(false);
    }
  };

  const applySubscriptionStatus = async () => {
    if (!manageProject || !manageFinance?.subscription) return;
    const subscription = manageFinance.subscription;
    const isActive = subscription.status === 'active';
    setManageBusy(true);
    try {
      if (isActive) {
        await financeService.subscriptionAction(manageProject.id, 'pause');
        toast('success', 'Mensalidade desativada. Cobranças já emitidas continuam válidas.');
      } else {
        const input: financeService.SubscriptionInput = {
          amountCents: subscription.amount_cents,
          dueDay: subscription.due_day,
          nextDueDate: activationDueDate || subscription.next_due_date,
          activate: true,
        };
        try {
          await financeService.saveSubscription(manageProject.id, input);
        } catch (error) {
          if (!(error instanceof Error) || error.message !== 'competencia-ja-liquidada') throw error;
          const accepted = window.confirm(
            'A competência do próximo vencimento já consta como paga. Deseja mesmo gerar uma nova cobrança para esse mês?',
          );
          if (!accepted) return;
          await financeService.saveSubscription(manageProject.id, {
            ...input,
            confirmPaidCompetence: true,
          });
        }
        toast('success', 'Mensalidade ativada. As próximas cobranças serão geradas automaticamente.');
      }
      setManageProject(null);
      setManageFinance(null);
      onChanged();
      await loadPayments();
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      const friendly: Record<string, string> = {
        'asaas-nao-configurado': 'A integração com o Asaas ainda não está configurada.',
        'assinatura-nao-sincronizada': 'Esta mensalidade ainda não foi sincronizada com o Asaas.',
        'cliente-obrigatorio-para-ativacao': 'Vincule um cliente antes de ativar a mensalidade.',
        'cpf-cnpj-obrigatorio-para-ativacao': 'Cadastre o CPF/CNPJ do cliente antes de ativar.',
        'descricao-mensalidade-obrigatoria': 'Descreva a mensalidade no projeto antes de ativar.',
      };
      toast('error', friendly[code] ?? (code || 'Falha ao atualizar a mensalidade.'));
    } finally {
      setManageBusy(false);
    }
  };

  if (linhas.length === 0) {
    return (
      <p className="costs__empty">
        Nenhuma mensalidade cadastrada. Defina o valor recorrente ao criar ou editar um projeto.
      </p>
    );
  }

  return (
    <div className="costs">
      {paymentsError && (
        <p className="fees__payment-error" role="alert">
          Não foi possível consultar os pagamentos de {competenceLabel}.
        </p>
      )}
      {servicesError && (
        <p className="fees__payment-error" role="alert">
          Não foi possível incluir os serviços previstos de {competenceLabel}.
        </p>
      )}
      <ul className="costs__list">
        {linhas.map((p) => {
          const activeForMonth = activeInCompetence(p);
          const items = compositionFor(p);
          const amountForMonth = monthTotal(items);
          const expectedForMonth = amountForMonth > 0;
          const expanded = expandedProjects.has(p.id);
          const projectPayments = paymentsByProject.get(p.id) ?? [];
          const hasSettledPayment = projectPayments.some((payment) =>
            ['confirmed', 'received', 'legacy_paid'].includes(payment.status),
          );
          const hasOpenAsaasPayment = projectPayments.some((payment) =>
            payment.source === 'asaas'
            && Boolean(payment.asaas_payment_id)
            && ['pending', 'overdue', 'failed'].includes(payment.status),
          );
          const canRegisterManual = Boolean(isAdmin && !hasSettledPayment && !hasOpenAsaasPayment);
          const authorizationState = p.client_id ? authorizationByClient[p.client_id] : undefined;
          const authorization = typeof authorizationState === 'object' ? authorizationState : null;
          const authorizationError = authorizationState === 'error';
          const authorizationReady = Boolean(authorization?.authorizationCurrent);
          const authorizationLink = authorization?.latestLink?.state === 'active'
            ? authorization.latestLink.url
            : null;
          const authorizationPending = Boolean(authorization?.linkRequired && authorizationLink);
          return (
            <li key={p.id} className={`fees__row${expectedForMonth ? '' : ' is-off'}`}>
              <span className="fees__main">
                <span className="fees__project-line">
                  {items.length > 1 && <button type="button"
                    className={`fees__expand${expanded ? ' is-open' : ''}`}
                    aria-expanded={expanded}
                    aria-label={`${expanded ? 'Ocultar' : 'Ver'} composição — ${p.name}`}
                    onClick={() => setExpandedProjects((current) => {
                      const next = new Set(current);
                      if (next.has(p.id)) next.delete(p.id); else next.add(p.id);
                      return next;
                    })}>
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>}
                  <button type="button" className="fees__entity-link fees__name"
                    onClick={() => onOpenProject?.(p)}>{p.name}</button>
                </span>
                {p.client_name && <button type="button" className="fees__entity-link fees__client"
                  onClick={() => onOpenProject?.(p)}>{p.client_name}</button>}
              </span>
              <span className="fees__due">{p.due_day ? `dia ${p.due_day}` : '—'}</span>
              <span className="costs__amount">
                {formatCurrencyFromCents(amountForMonth)}
              </span>
              <span className="fees__billing">
                {projectPayments.length > 0 ? projectPayments.map((currentPayment, index) => {
                  const canRegisterOutside = Boolean(
                    isAdmin && currentPayment.asaas_payment_id && currentPayment.source === 'asaas'
                    && ['pending', 'overdue', 'failed'].includes(currentPayment.status),
                  );
                  return <span className="fees__billing-actions" key={currentPayment.id}>
                    {/* Cobrança com ação (aberta no Asaas) precisa ser identificada, ex.: duplicada. */}
                    {projectPayments.length > 1 && canRegisterOutside && <small>
                      Cobrança {index + 1}{currentPayment.item_name ? ` · ${currentPayment.item_name}` : ''}</small>}
                    {canRegisterOutside && <button type="button" className="panel-iconbtn fees__billing-icon"
                      aria-label="Registrar pagamento por fora" title="Registrar pagamento por fora"
                      disabled={busyPaymentId === currentPayment.id}
                      onClick={() => setConfirmingReceipt({ kind: 'asaas', project: p, payment: currentPayment })}>
                      <Banknote size={14} />
                    </button>}
                    {canRegisterOutside && <button type="button" className="panel-iconbtn fees__billing-icon"
                      aria-label="Cancelar cobrança mensal" title="Cancelar esta cobrança no Asaas"
                      disabled={busyPaymentId === currentPayment.id}
                      onClick={() => setConfirmingCancel({ project: p, payment: currentPayment })}>
                      <Trash2 size={14} />
                    </button>}
                    {/* Várias cobranças no mês: o status de cada uma fica na composição (seta). */}
                    {(projectPayments.length === 1 || index === 0) && <span
                      className={`finance-badge finance-badge--${monthStatus(projectPayments).status}`}>
                      {projectPayments.length === 1 ? PAYMENT_STATUS[currentPayment.status] : monthStatus(projectPayments).label}
                    </span>}
                  </span>;
                }) : authorizationLoading ? <span className="finance-badge finance-badge--not-issued">
                  Consultando cartão
                </span> : !authorizationReady ? <span className="fees__authorization">
                  {authorizationPending && authorizationLink ? <button type="button"
                    className="panel-btn panel-btn--ghost panel-btn--sm fees__authorization-link"
                    onClick={() => void copyAuthorizationLink(authorizationLink)}>
                    <Copy size={13} aria-hidden="true" /> Copiar autorização
                  </button> : null}
                  <span className={`finance-badge finance-badge--${authorizationPending ? 'pending' : 'not-issued'}`}>
                    <ShieldOff size={12} aria-hidden="true" />
                    {authorizationPending ? 'Aguardando autorização' : authorizationError
                      ? 'Consulta indisponível' : authorization?.linkIssue === 'assinatura-fixa-existente'
                      ? 'Assinatura Asaas já ativa' : authorization?.linkIssue === 'cobranca-recorrente-nao-configurada'
                        ? 'Cartão não autorizado' : authorization?.linkRequired ? 'Link indisponível'
                          : authorization ? 'Autorização indisponível' : 'Não configurado'}
                  </span>
                </span> : <span className="fees__authorization">
                  <span className="finance-badge finance-badge--active"><ShieldCheck size={12} aria-hidden="true" /> Cartão autorizado</span>
                  <span className="finance-badge finance-badge--not-issued">
                    {paymentsLoading ? 'Consultando' : activeForMonth ? 'Não emitida' : 'Sem cobrança'}
                  </span>
                </span>}
                {canRegisterManual && (
                  <button type="button" className="panel-iconbtn fees__billing-icon"
                    aria-label={`Registrar pagamento recebido — ${p.name}`}
                    title="Registrar pagamento recebido direto pela empresa"
                    disabled={busyPaymentId === p.id || paymentsLoading}
                    onClick={() => setConfirmingReceipt({ kind: 'manual', project: p })}>
                    <Banknote size={14} />
                  </button>
                )}
              </span>
              {items.length > 1 ? (
                // Vários itens: cada um tem o próprio Ativar/Pausar na composição (seta).
                <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <button type="button" className={`costs__toggle fees__status-button${items.some((i) => i.active) ? ' is-on' : ''}`}
                    aria-label={`Ver itens de ${p.name}`}
                    onClick={() => setExpandedProjects((current) => new Set(current).add(p.id))}>
                    {items.filter((i) => i.active).length} de {items.length} ativos
                  </button>
                  {isAdmin && items.some((i) => i.active) && <MonthlyLinkActions projectName={p.name}
                    link={monthlyLinks[p.id]} busy={busyPaymentId === p.id} onGenerate={() => void generateLink(p)}
                    onCopy={(url) => void copyLink(url)} onSent={(linkId) => void markLinkSent(linkId)} />}
                </span>
              ) : isAdmin ? (
                // Ativar/pausar direto (só acompanhamento). Ativa: o link do mês fica ao lado.
                // Cobrada pelo provedor: o clique abre a gestão dela.
                <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <button
                    type="button"
                    className={`costs__toggle fees__status-button${activeForMonth ? ' is-on' : ''}`}
                    aria-label={`${activeForMonth ? 'Pausar' : 'Ativar'} mensalidade de ${p.name}`}
                    title={p.subscription_active && !activeForMonth ? 'Inativa nesta competência; a recorrência já está ativada para um mês posterior.' : undefined}
                    disabled={busyPaymentId === p.id}
                    onClick={() => void (items[0] ? toggleRecurringItem(p, items[0]) : openSubscriptionManagement(p))}
                  >
                    {activeForMonth ? 'Ativa' : 'Inativa'}
                  </button>
                  {activeForMonth && <MonthlyLinkActions projectName={p.name} link={monthlyLinks[p.id]}
                    busy={busyPaymentId === p.id} onGenerate={() => void generateLink(p)}
                    onCopy={(url) => void copyLink(url)} onSent={(linkId) => void markLinkSent(linkId)} />}
                </span>
              ) : (
                <span className={`costs__toggle${activeForMonth ? ' is-on' : ''}`}>
                  {activeForMonth ? 'Ativa' : 'Inativa'}
                </span>
              )}
              {items.length > 1 && expanded && (
                <RecurringItemsBreakdown label={`Composição de ${p.name} em ${competenceLabel}`} items={items}
                  paymentStatus={PAYMENT_STATUS} isAdmin={isAdmin} busy={busyPaymentId === p.id}
                  onToggle={(item) => void toggleRecurringItem(p, item)} />
              )}
            </li>
          );
        })}
      </ul>

      <div className="costs__total">
        <span>
          Total ativo · {ativas} de {linhas.length}
          {parada > 0 && (
            <small className="fees__parada">
              {' '}
              — {formatCurrencyFromCents(parada)}/mês inativo nesta competência
            </small>
          )}
        </span>
        <strong>{formatCurrencyFromCents(total)}</strong>
      </div>

      {manageProject && (
        <PanelOverlay
          variant="modal"
          labelledBy="subscription-status-title"
          onClose={() => { if (!manageBusy) setManageProject(null); }}
        >
          <div className="subscription-confirm">
            {manageLoading ? (
              <>
                <h2 id="subscription-status-title" style={{ position: 'absolute', clip: 'rect(0 0 0 0)' }}>
                  Consultando mensalidade
                </h2>
                <div className="subscription-confirm__loading" role="status">
                  <LoaderCircle size={18} aria-hidden="true" /> Consultando mensalidade…
                </div>
              </>
            ) : manageFinance?.subscription ? (<>
              {(manageFinance.subscription.sync_error || manageFinance.subscription.operation_error) &&
                <p className="finance-warning" role="alert">
                  {manageFinance.subscription.sync_error || manageFinance.subscription.operation_error}</p>}
              {(() => {
                const subscription = manageFinance.subscription;
                const monthlyLink = manageFinance.subscriptionLink;
                const linkedStore = manageFinance.storeSubscriptions?.find((item) => item.project_id === manageProject.id);
                const unlinkedStore = manageFinance.storeSubscriptions?.filter((item) => !item.project_id) ?? [];
                const priorCheckout = manageFinance.hostingCheckout;
                const hasOldCheckout = Boolean(priorCheckout &&
                  ['queued', 'active', 'uncertain', 'paid'].includes(priorCheckout.status));
                const tenkaFlow = Boolean(monthlyLink || (!hasOldCheckout
                  && !subscription.asaas_subscription_id
                  && (subscription.hosting_status !== 'legacy' || subscription.status !== 'active')));
                if (linkedStore) return <>
                  <div><p className="panel-eyebrow">Mensalidade · {manageProject.name}</p>
                    <h2 id="subscription-status-title">Cobrança gerenciada pela Loja</h2></div>
                  <div className="subscription-confirm__impact">
                    <strong>{linkedStore.description}</strong>
                    <p>{formatCurrencyFromCents(linkedStore.amount_cents)} por ciclo. Esta assinatura já é cobrada no cartão pela Loja. A Tenka não emite outra mensalidade para este projeto.</p>
                  </div>
                  <div className="subscription-confirm__actions"><Link className="panel-btn" to="/painel/admin/loja">Ver na Loja</Link>
                    <button type="button" className="panel-btn panel-btn--ghost" onClick={() => setManageProject(null)}>Fechar</button></div>
                </>;
                if (tenkaFlow) return <>
                  <div>
                    <p className="panel-eyebrow">Mensalidade · {manageProject.name}</p>
                    <h2 id="subscription-status-title">{monthlyLink?.method === 'card' && subscription.status === 'active'
                      ? 'Cartão autorizado' : monthlyLink?.method === 'pix'
                        ? 'Pix mensal ativo' : 'Link da mensalidade'}</h2>
                  </div>
                  <div className="subscription-confirm__impact">
                    <strong>{subscription.service_name || 'Descrição pendente'}</strong>
                    <p>{formatCurrencyFromCents(subscription.amount_cents)} por mês.
                      Primeiro vencimento: {formatDateLabel(monthlyLink?.first_due_date
                        ?? subscription.first_due_date ?? subscription.next_due_date)}.</p>
                    <p>O cliente escolhe Pix ou cartão de crédito com cobrança automática no link da TENKA.
                      Cada pagamento confirmado entra no histórico da competência correspondente.</p>
                  </div>
                  {unlinkedStore.length > 0 && <p className="finance-warning" role="alert">
                    Este cliente tem {unlinkedStore.length} assinatura(s) da Loja sem projeto vinculado.
                    Vincule cada uma na <Link to="/painel/admin/loja">Loja</Link> antes de gerar outra mensalidade.
                  </p>}
                  {!manageProject.finalized_at && manageProject.status !== 'finalizado' && subscription.hosting_status !== 'legacy'
                    ? <p role="status">O link fica disponível depois da entrega do projeto.</p>
                    : subscription.status === 'cancelled' && !monthlyLink
                      ? <p role="status">Esta mensalidade foi cancelada. Uma nova contratação requer revisão do contrato.</p>
                    : monthlyLink ? <div className="subscription-confirm__actions">
                      <a className="panel-btn panel-btn--primary" href={monthlyLink.url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Abrir link TENKA</a>
                      <button type="button" className="panel-btn panel-btn--ghost" onClick={() => void copyLink(monthlyLink.url)}><Copy size={14} /> Copiar link</button>
                    </div> : unlinkedStore.length > 0 ? null : <button type="button" className="panel-btn panel-btn--primary"
                      disabled={manageBusy || !subscription.service_name?.trim()}
                      onClick={() => void createMonthlyLink()}>Criar e copiar link da mensalidade</button>}
                  {monthlyLink?.checkout_state === 'uncertain' &&
                    <p className="finance-warning" role="alert">A criação da cobrança precisa de revisão antes de outro envio.</p>}
                  {monthlyLink?.method && monthlyLink.checkout_state === 'ready' &&
                    <SubscriptionMethodChange projectId={manageProject.id} method={monthlyLink.method}
                      nextDueDate={subscription.next_due_date} pending={monthlyLink.method_change_pending}
                      pendingError={monthlyLink.method_change_error}
                      onChanged={() => { void financeService.fetchProjectFinance(manageProject.id).then(setManageFinance); onChanged(); }} />}
                  {monthlyLink?.method === 'card' && monthlyLink.mp_preapproval_id && !monthlyLink.method_change_pending &&
                    <button type="button" className="panel-btn panel-btn--danger" disabled={manageBusy}
                      onClick={() => void cancelMonthlyCard()}>Cancelar cobrança automática</button>}
                  {monthlyLink?.method === 'pix' && !monthlyLink.method_change_pending && ['active', 'inactive'].includes(subscription.status) &&
                    <button type="button" className="panel-btn panel-btn--ghost" disabled={manageBusy}
                      onClick={() => void toggleMonthlyPix(subscription.status !== 'active')}>
                      {subscription.status === 'active' ? 'Pausar próximas cobranças' : 'Reativar próximas cobranças'}
                    </button>}
                  <div className="subscription-confirm__actions">
                    <button type="button" className="panel-btn panel-btn--ghost" onClick={() => setManageProject(null)}>Fechar</button>
                  </div>
                </>;
                if (subscription.hosting_status && subscription.hosting_status !== 'legacy') {
                  const checkout = manageFinance.hostingCheckout;
                  const labels: Record<string, string> = {
                    pending_delivery: 'Contratada e aguardando a entrega',
                    checkout_pending: 'Aguardando autorização do cliente',
                    checkout_uncertain: 'Criação incerta — não gere outro Checkout',
                    authorized: 'Autorizada e aguardando o primeiro ciclo',
                    active: 'Recorrência ativa',
                    checkout_expired: 'Checkout expirado',
                    checkout_cancelled: 'Checkout cancelado',
                    cancelled: 'Hospedagem cancelada',
                    error: 'Atenção necessária',
                  };
                  return <>
                    <div>
                      <p className="panel-eyebrow">Hospedagem · {manageProject.name}</p>
                      <h2 id="subscription-status-title">{labels[subscription.hosting_status] ?? subscription.hosting_status}</h2>
                    </div>
                    <div className="subscription-confirm__impact">
                      <strong>Checkout já emitido</strong>
                      <p>Este contrato segue o Checkout emitido antes da mudança para o link da TENKA.</p>
                      <p>Primeiro vencimento: {subscription.delivery_triggered_at
                        ? formatDateLabel(subscription.first_due_date ?? subscription.next_due_date)
                        : 'um mês após a entrega real'}.</p>
                    </div>
                    {checkout?.checkout_url && ['active', 'paid'].includes(checkout.status) && <div className="subscription-confirm__actions">
                      <a className="panel-btn panel-btn--primary" href={checkout.checkout_url} target="_blank" rel="noreferrer"><ExternalLink size={14} /> Abrir Checkout</a>
                      <button type="button" className="panel-btn panel-btn--ghost" onClick={() => void copyLink(checkout.checkout_url)}><Copy size={14} /> Copiar link</button>
                      {checkout.status === 'active' && <button type="button" className="panel-btn panel-btn--ghost" disabled={manageBusy} onClick={() => {
                        const reason = (window.prompt('Por que este Checkout será cancelado?') ?? '').trim();
                        if (reason.length < 3) return;
                        setManageBusy(true);
                        void financeService.cancelHostingCheckout(manageProject.id, reason)
                          .then(() => {
                            toast('success', 'Checkout cancelado.');
                            setManageProject(null);
                            onChanged();
                          })
                          .catch((error: unknown) => toast('error', error instanceof Error ? error.message : 'Falha ao cancelar o Checkout.'))
                          .finally(() => setManageBusy(false));
                      }}><Trash2 size={14} /> Cancelar Checkout</button>}
                    </div>}
                    <div className="subscription-confirm__actions">
                      <button type="button" className="panel-btn panel-btn--ghost" disabled={manageBusy} onClick={() => setManageProject(null)}>Fechar</button>
                    </div>
                  </>;
                }
                const isActivating = subscription.status !== 'active';
                const selectedDueDate = activationDueDate || subscription.next_due_date;
                const today = localIsoDate();
                const selectedDateIsPast = isActivating && Boolean(selectedDueDate) && selectedDueDate < today;
                const suggestedDueDate = selectedDateIsPast
                  ? nextAvailableMonthlyDueDate(selectedDueDate, subscription.due_day, today)
                  : '';
                return <>
                <div>
                  <p className="panel-eyebrow">Mensalidade · {manageProject.name}</p>
                  <h2 id="subscription-status-title">
                    {subscription.status === 'active'
                      ? 'Desativar mensalidade?'
                      : subscription.asaas_subscription_id
                        ? 'Reativar mensalidade?'
                        : 'Ativar mensalidade?'}
                  </h2>
                </div>

                {subscription.status === 'active' ? (
                  <div className="subscription-confirm__impact">
                    <strong>O que acontece ao desativar</strong>
                    <p>As próximas cobranças deixam de ser geradas até você reativar.</p>
                    <p>Cobranças já emitidas, inclusive pendentes ou vencidas, continuam registradas e podem ser pagas normalmente.</p>
                  </div>
                ) : (
                  <div className="subscription-confirm__impact">
                    <strong>O que acontece ao ativar</strong>
                    <p>{subscription.asaas_subscription_id
                      ? 'O Asaas gerará as próximas cobranças'
                      : 'O aplicativo criará cada cobrança no Asaas sete dias antes do vencimento'} de {formatCurrencyFromCents(subscription.amount_cents)}, com vencimento no dia {subscription.due_day}.</p>
                    <p>O histórico anterior permanece inalterado.</p>
                  </div>
                )}

                {isActivating && (
                  <div className="subscription-confirm__field">
                    <label htmlFor="subscription-start-month">Mês de início</label>
                    <input
                      id="subscription-start-month"
                      type="month"
                      value={selectedDueDate.slice(0, 7)}
                      disabled={manageBusy || subscription.status === 'pending_activation'}
                      onChange={(event) => setActivationDueDate(
                        monthlyDueDate(event.target.value, subscription.due_day),
                      )}
                    />
                    <p>
                      Primeira cobrança em {formatDateLabel(selectedDueDate)}. Depois o ciclo segue todo mês no dia {subscription.due_day}.
                    </p>
                  </div>
                )}

                {selectedDateIsPast && (
                  <div className="finance-warning subscription-confirm__warning" role="alert">
                    <span>
                      O vencimento de {formatDateLabel(selectedDueDate)} já passou. Para começar sem cobrança retroativa,
                      use {formatDateLabel(suggestedDueDate)}.
                    </span>
                    <button
                      type="button"
                      className="panel-btn panel-btn--ghost"
                      disabled={manageBusy || !suggestedDueDate}
                      onClick={() => setActivationDueDate(suggestedDueDate)}
                    >
                      Usar próximo ciclo
                    </button>
                  </div>
                )}

                {!manageFinance.configured || !manageFinance.project.client_id || !manageFinance.project.cpf_cnpj ? (
                  <p className="finance-warning">
                    {!manageFinance.configured
                      ? 'A integração com o Asaas ainda não está configurada.'
                      : !manageFinance.project.client_id
                        ? 'Vincule um cliente ao projeto antes de ativar.'
                        : 'Cadastre o CPF/CNPJ do cliente antes de ativar.'}
                  </p>
                ) : null}

                <div className="subscription-confirm__actions">
                  <button type="button" className="panel-btn panel-btn--ghost"
                    disabled={manageBusy} onClick={() => setManageProject(null)}>
                    Voltar
                  </button>
                  <button
                    type="button"
                    className={`panel-btn ${subscription.status === 'active' ? 'panel-btn--danger' : 'panel-btn--primary'}`}
                    disabled={manageBusy || subscription.status === 'pending_activation' || selectedDateIsPast || (
                      subscription.status !== 'active' && (
                        !manageFinance.configured || !manageFinance.project.client_id || !manageFinance.project.cpf_cnpj
                      )
                    )}
                    onClick={() => void applySubscriptionStatus()}
                  >
                    {manageBusy
                      ? 'Processando…'
                      : subscription.status === 'active'
                        ? 'Sim, desativar'
                        : subscription.status === 'pending_activation'
                          ? 'Ativação em andamento'
                          : subscription.asaas_subscription_id
                            ? 'Sim, reativar'
                            : 'Sim, ativar'}
                  </button>
                </div>
              </>;
              })()}</>
            ) : (
              <>
                <h2 id="subscription-status-title">Mensalidade indisponível</h2>
                <p className="panel-field__hint">Não foi possível localizar a configuração desta mensalidade.</p>
                <div className="subscription-confirm__actions">
                  <button type="button" className="panel-btn panel-btn--ghost" onClick={() => setManageProject(null)}>Fechar</button>
                </div>
              </>
            )}
          </div>
        </PanelOverlay>
      )}

      {confirmingReceipt?.kind === 'asaas' && (
        <ConfirmDialog
          title="Registrar pagamento por fora"
          description={<>
            O Asaas vai dar a mensalidade por recebida e avisar o cliente. A Tenka
            só mostra como paga depois que o webhook confirmar.
          </>}
          details={[
            { label: 'Projeto', value: confirmingReceipt.project.name },
            { label: 'Competência', value: competenceLabel },
            {
              label: 'Valor',
              value: formatCurrencyFromCents(confirmingReceipt.payment.amount_cents),
            },
          ]}
          dateField={{ label: 'Data em que o dinheiro entrou', value: localIsoDate(), max: localIsoDate() }}
          warning="A Tenka não desfaz uma baixa manual: reverter exige o painel do Asaas. Seu nome fica no histórico do projeto."
          confirmLabel="Registrar pagamento"
          busy={busyPaymentId === confirmingReceipt.payment.id}
          onConfirm={(date) => void registerOutside(confirmingReceipt.payment, date)}
          onCancel={() => setConfirmingReceipt(null)}
        />
      )}

      {confirmingReceipt?.kind === 'manual' && (
        <ConfirmDialog
          title="Registrar pagamento recebido"
          description="Registra a mensalidade como paga na Tenka porque o dinheiro entrou direto na empresa. Nenhuma cobrança do Asaas será criada, paga ou cancelada."
          details={[
            { label: 'Projeto', value: confirmingReceipt.project.name },
            { label: 'Competência selecionada', value: competenceLabel },
            { label: 'Valor', value: formatCurrencyFromCents(confirmingReceipt.project.monthly_fee_cents) },
          ]}
          dateField={{ label: 'Data em que o dinheiro entrou', value: localIsoDate(), max: localIsoDate() }}
          textField={{
            label: 'Observação do pagamento',
            placeholder: 'Ex.: PIX da empresa, transferência para conta PJ, dinheiro, cartão...',
            minLength: 3,
          }}
          warning={`Este registro paga somente ${competenceLabel}. Se o dinheiro recebido for de outro mês, selecione esse mês na Carteira antes de registrar. Seu nome, a data e a observação ficam no histórico do projeto.`}
          confirmLabel="Registrar pagamento"
          busy={busyPaymentId === confirmingReceipt.project.id}
          onConfirm={(date, notes) => void registerManual(confirmingReceipt.project, date, notes)}
          onCancel={() => setConfirmingReceipt(null)}
        />
      )}

      {confirmingCancel && (
        <ConfirmDialog
          title="Cancelar cobrança mensal"
          description="Cancela somente esta cobrança no Asaas. As demais cobranças e a recorrência continuam ativas."
          details={[
            { label: 'Projeto', value: confirmingCancel.project.name },
            { label: 'Valor', value: formatCurrencyFromCents(confirmingCancel.payment.amount_cents) },
          ]}
          textField={{ label: 'Motivo do cancelamento', placeholder: 'Ex.: cobrança duplicada', minLength: 3 }}
          warning="O motivo e seu nome ficam registrados no histórico do projeto."
          tone="danger"
          confirmLabel="Cancelar cobrança"
          busy={busyPaymentId === confirmingCancel.payment.id}
          onConfirm={(_date, reason) => void cancelCharge(confirmingCancel.payment, reason)}
          onCancel={() => setConfirmingCancel(null)}
        />
      )}
    </div>
  );
}
