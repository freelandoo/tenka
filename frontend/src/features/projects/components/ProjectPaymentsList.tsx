import { useCallback, useEffect, useMemo, useState } from 'react';
import { Banknote, CalendarPlus, Check, ChevronDown, Copy, ExternalLink, PencilLine, Plus, ReceiptText, RotateCcw, Trash2, X } from 'lucide-react';
import { subscribeRealtime } from '../../../lib/api/events';
import type { ProjectPaymentRow } from '../../../lib/supabase/database.types';
import * as finance from '../../finance/financeService';
import { cents, formatCurrencyFromCents, formatDate } from '../../panel/format';
import { useToast } from '../../panel/ToastContext';
import { ProjectPaymentPlanDrawer } from './ProjectPaymentPlanDrawer';
import { ConfirmDialog } from '../../panel/ConfirmDialog';
import { PanelOverlay } from '../../panel/PanelOverlay';

interface ProjectPaymentsListProps {
  isAdmin: boolean;
}

interface PaymentGroup {
  projectId: string;
  projectName: string;
  clientName: string;
  items: ProjectPaymentRow[];
  totalCents: number;
  paidCount: number;
  hasStages: boolean;
}

const STATUS_LABEL: Record<ProjectPaymentRow['status'], string> = {
  draft: 'Rascunho',
  pending: 'Pendente',
  paid: 'Pago',
  cancelled: 'Cancelado',
  refunded: 'Estornado',
  refund_requested: 'Estorno pedido',
  chargeback: 'Chargeback',
  overdue: 'Em atraso',
  failed: 'Falha',
  awaiting_risk_analysis: 'Em análise de risco',
};

/** Ação pendente de confirmação — nenhuma delas tem desfazer na Tenka. */
type PendingConfirm =
  | { kind: 'receipt'; item: ProjectPaymentRow }
  | { kind: 'localReceipt'; item: ProjectPaymentRow }
  | { kind: 'cancelledReceipt'; item: ProjectPaymentRow }
  | { kind: 'regenerate'; item: ProjectPaymentRow }
  | { kind: 'split'; item: ProjectPaymentRow }
  | { kind: 'correct'; item: ProjectPaymentRow }
  | { kind: 'cancel'; item: ProjectPaymentRow };

function localIsoDate(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function ProjectPaymentsList({ isAdmin }: ProjectPaymentsListProps) {
  const { toast } = useToast();
  const [payments, setPayments] = useState<ProjectPaymentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [dateEditorId, setDateEditorId] = useState<string | null>(null);
  const [dateValue, setDateValue] = useState('');
  const [confirming, setConfirming] = useState<PendingConfirm | null>(null);
  const [consolidating, setConsolidating] = useState<{
    item: ProjectPaymentRow;
    dueDate: string;
    preview: finance.ConsolidatedChargePreview;
    selected: Set<string>;
  } | null>(null);
  const [planEditor, setPlanEditor] = useState<{
    project: { id: string; name: string; value_cents: number };
    appendStage: boolean;
    correctionPaymentId?: string;
  } | null>(null);
  const [pendingCorrection, setPendingCorrection] = useState<{
    paymentId: string;
    project: { id: string; name: string; value_cents: number };
    splitAfterCancellation: boolean;
  } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const overview = await finance.fetchFinanceOverview();
      setPayments(overview.projectPayments);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(
    () => subscribeRealtime(['project_payments', 'projects'], () => void load()),
    [load],
  );

  const groups = useMemo<PaymentGroup[]>(() => {
    const grouped = new Map<string, ProjectPaymentRow[]>();
    for (const item of payments) {
      const items = grouped.get(item.project_id) ?? [];
      items.push(item);
      grouped.set(item.project_id, items);
    }
    return Array.from(grouped.entries()).map(([projectId, unsorted]) => {
      const items = [...unsorted].sort((a, b) => a.position - b.position);
      const first = items[0];
      return {
        projectId,
        projectName: first?.project_name || 'Projeto',
        clientName: first?.client_name || '',
        items,
        totalCents: cents(first?.project_value_cents) || items.reduce((sum, item) => sum + cents(item.amount_cents), 0),
        paidCount: items.filter((item) => item.status === 'paid').length,
        hasStages: items.length > 1 || first?.name !== 'Pagamento do projeto',
      };
    });
  }, [payments]);

  useEffect(() => {
    if (!pendingCorrection) return;
    const item = payments.find((payment) => payment.id === pendingCorrection.paymentId);
    if (item?.provider_status !== 'CORRECTION_REQUIRED' || item.sync_status !== 'local') return;
    setPlanEditor({
      project: pendingCorrection.project,
      appendStage: pendingCorrection.splitAfterCancellation,
      correctionPaymentId: item.id,
    });
    setPendingCorrection(null);
  }, [payments, pendingCorrection]);

  const summary = useMemo(() => {
    let pendingTotal = 0;
    let pendingCount = 0;
    let paidCount = 0;
    for (const item of payments) {
      if (['pending', 'overdue', 'failed', 'awaiting_risk_analysis'].includes(item.status)) {
        pendingTotal += cents(item.amount_cents);
        pendingCount += 1;
      } else if (item.status === 'paid') {
        paidCount += 1;
      }
    }
    return { pendingTotal, pendingCount, paidCount };
  }, [payments]);

  const toggleExpanded = (projectId: string) => setExpanded((current) => {
    const next = new Set(current);
    if (next.has(projectId)) next.delete(projectId);
    else next.add(projectId);
    return next;
  });

  const openPlan = (group: PaymentGroup) => {
    const openProviderCharge = group.items.find((item) =>
      ['pending', 'overdue', 'failed', 'awaiting_risk_analysis'].includes(item.status)
      && Boolean(item.asaas_payment_id || item.external_reference?.includes(':checkout:')),
    );
    if (openProviderCharge) {
      setConfirming({ kind: 'split', item: openProviderCharge });
      return;
    }
    setPlanEditor({
      project: { id: group.projectId, name: group.projectName, value_cents: group.totalCents },
      appendStage: true,
    });
  };

  const openCorrection = (item: ProjectPaymentRow) => {
    setPlanEditor({
      project: {
        id: item.project_id,
        name: item.project_name || 'Projeto',
        value_cents: cents(item.project_value_cents),
      },
      appendStage: false,
      correctionPaymentId: item.id,
    });
  };

  const registerLocal = async (item: ProjectPaymentRow, paymentDate: string) => {
    setBusyId(item.id);
    try {
      if (item.virtual) {
        await finance.setDefaultProjectPayment(item.project_id, true, undefined, paymentDate);
      } else {
        await finance.updateProjectPayment(item.id, { status: 'paid', paymentDate });
      }
      toast('success', 'Pagamento local registrado. Nenhuma cobrança do Asaas foi alterada.');
      setConfirming(null);
      await load();
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível atualizar o pagamento.');
    } finally {
      setBusyId(null);
    }
  };

  const markCancelledPaid = async (
    item: ProjectPaymentRow, paymentDate: string, reason: string,
  ) => {
    setBusyId(item.id);
    try {
      await finance.markCancelledProjectPaymentPaid(item.id, paymentDate, reason);
      toast('success', 'Pagamento marcado como pago na Tenka.');
      setConfirming(null);
      await load();
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível registrar o pagamento.');
    } finally { setBusyId(null); }
  };

  const regenerateCheckout = async (
    item: ProjectPaymentRow, dueDate: string, reason: string,
  ) => {
    setBusyId(item.id);
    try {
      await finance.regenerateCancelledProjectCheckout(item.id, dueDate, reason);
      toast('success', 'Novo Checkout enviado para geração no Asaas.');
      setConfirming(null);
      await load();
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível gerar o novo Checkout.');
    } finally { setBusyId(null); }
  };

  const generateCharge = async (item: ProjectPaymentRow) => {
    setBusyId(item.id);
    try {
      const result = item.virtual
        ? await finance.createDefaultProjectCharge(item.project_id)
        : await finance.createProjectCharge(item.id);
      if ('billingIssue' in result && result.billingIssue) {
        const messages: Record<string, string> = {
          'asaas-nao-configurado': 'A data foi salva, mas o Asaas não está configurado.',
          'cliente-obrigatorio': 'A data foi salva, mas associe um cliente antes de gerar a cobrança.',
          'cpf-cnpj-obrigatorio': 'A data foi salva, mas cadastre o CPF/CNPJ antes de gerar a cobrança.',
        };
        toast('error', messages[result.billingIssue] ?? 'A data foi salva, mas a cobrança não pôde ser gerada.');
      } else {
        toast('success', 'Checkout enviado ao Asaas: Pix à vista ou cartão em até 6x.');
      }
      await load();
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível gerar a cobrança.');
    } finally { setBusyId(null); }
  };

  const createSingleCharge = async (item: ProjectPaymentRow) => {
    setBusyId(item.id);
    try {
      await finance.createProjectCharge(item.id);
      toast('success', 'Checkout enviado ao Asaas: Pix à vista ou cartão em até 6x.');
      setConsolidating(null);
      await load();
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível gerar a cobrança.');
    } finally { setBusyId(null); }
  };

  const createConsolidatedCharge = async (
    state: NonNullable<typeof consolidating>,
    mode: 'all' | 'selected',
  ) => {
    const selectedKeys = mode === 'all'
      ? new Set(state.preview.items.map((candidate) => `${candidate.kind}:${candidate.id}`))
      : state.selected;
    const items = state.preview.items
      .filter((candidate) => selectedKeys.has(`${candidate.kind}:${candidate.id}`))
      .map((candidate) => ({ kind: candidate.kind, id: candidate.id }));
    if (!items.some((candidate) => candidate.kind === 'project_payment' && candidate.id === state.item.id)) {
      toast('error', 'A cobrança atual precisa estar no pacote.');
      return;
    }
    setBusyId(state.item.id);
    try {
      const result = await finance.createConsolidatedProjectCharge(state.item.id, state.dueDate, items);
      toast('success', `${result.itemCount} item(ns) enviados para cobrança consolidada.`);
      setConsolidating(null);
      await load();
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível gerar a cobrança consolidada.');
    } finally { setBusyId(null); }
  };

  const registerOutside = async (item: ProjectPaymentRow, paymentDate: string) => {
    setBusyId(item.id);
    try {
      await finance.registerProjectPaymentOutside(item.id, paymentDate);
      toast('success', 'Pagamento registrado no Asaas. Aguardando confirmação pelo webhook.');
      setConfirming(null);
      await load();
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível registrar o pagamento.');
    } finally { setBusyId(null); }
  };

  const cancelCharge = async (
    item: ProjectPaymentRow, reason: string, prepareCorrection = false,
    splitAfterCancellation = false,
  ) => {
    setBusyId(item.id);
    try {
      // Depois que o cliente escolhe a forma de pagamento no Checkout, o
      // vínculo passa a ter também um payment id. Nesse caso é a cobrança
      // concreta que deve ser cancelada, não apenas a sessão de escolha.
      if (!item.asaas_payment_id && item.external_reference?.includes(':checkout:')) {
        await finance.cancelProjectCheckout(item.id, reason, prepareCorrection);
      } else {
        await finance.cancelProjectCharge(item.id, reason, prepareCorrection);
      }
      if (prepareCorrection) {
        setPendingCorrection({
          paymentId: item.id,
          project: {
            id: item.project_id,
            name: item.project_name || 'Projeto',
            value_cents: cents(item.project_value_cents),
          },
          splitAfterCancellation,
        });
        toast('success', 'Cancelamento enviado. O editor abre assim que o Asaas confirmar.');
      } else {
        toast('success', 'Cancelamento enviado ao Asaas.');
      }
      setConfirming(null);
      await load();
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível cancelar a cobrança.');
    } finally { setBusyId(null); }
  };

  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      toast('success', 'Link da cobrança copiado.');
    } catch {
      toast('error', 'Não foi possível copiar o link da cobrança.');
    }
  };

  const copyTenkaLink = async (item: ProjectPaymentRow) => {
    setBusyId(item.id);
    try {
      const link = await finance.createProjectPaymentLink(item.id);
      if (item.due_date) await copyLink(link.url);
      else toast('success', 'Link preparado. Defina o vencimento antes de copiá-lo.');
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível preparar o link da Tenka.');
    } finally { setBusyId(null); }
  };

  const renderPaymentActions = (item: ProjectPaymentRow, label: string) => {
    const busy = busyId === item.id;
    const integrated = item.sync_status !== 'local';
    if (item.status === 'cancelled') {
      return <span className="project-payments__actions">
        <button type="button" className="panel-iconbtn fees__billing-icon"
          aria-label={`Marcar cancelada como paga — ${label}`}
          title="Marcar como pago na Tenka, com data e motivo"
          disabled={!isAdmin || busy}
          onClick={() => setConfirming({ kind: 'cancelledReceipt', item })}>
          <Banknote size={14} />
        </button>
        {item.kind === 'stage' && <button type="button" className="panel-iconbtn fees__billing-icon"
          aria-label={`Gerar novo Checkout — ${label}`}
          title="Gerar um novo Checkout no Asaas"
          disabled={!isAdmin || busy}
          onClick={() => setConfirming({ kind: 'regenerate', item })}>
          <RotateCcw size={14} />
        </button>}
      </span>;
    }
    if (!integrated) {
      if (item.provider_status === 'CORRECTION_REQUIRED') {
        return <span className="project-payments__actions">
          <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm"
            aria-label={`Ajustar valor e data — ${label}`} title="Continuar correção no plano"
            disabled={!isAdmin || busy} onClick={() => openCorrection(item)}>
            <PencilLine size={13} /> Ajustar
          </button>
        </span>;
      }
      const chargeTitle = 'Gerar Checkout no Asaas: Pix à vista ou cartão em até 6x.';
      return <span className="project-payments__actions">
        {['pending', 'overdue'].includes(item.status) && item.kind === 'stage' && !item.virtual
          && item.description?.trim() && <button type="button" className="panel-iconbtn fees__billing-icon"
            aria-label={`Copiar link Tenka — ${label}`} title="Copiar link de pagamento da Tenka"
            disabled={!isAdmin || busy} onClick={() => void copyTenkaLink(item)}><Copy size={14} /></button>}
        {item.status === 'pending' && item.kind !== 'stage' && (
          <button type="button" className="panel-iconbtn fees__billing-icon"
            aria-label={`Gerar cobrança — ${label}`} title={chargeTitle}
            disabled={!isAdmin || busy} onClick={() => void generateCharge(item)}>
            <ReceiptText size={14} />
          </button>
        )}
        {['pending', 'overdue'].includes(item.status) && item.kind === 'stage' && !item.virtual && !item.description?.trim()
          && <small className="finance-warning">Descreva esta etapa no plano antes de cobrar.</small>}
        {item.status === 'pending' && <button type="button" className="panel-iconbtn fees__billing-icon"
          disabled={!isAdmin || busy} aria-label={`Marcar como pago — ${label}`}
          title="Marcar como pago na Tenka; não altera nenhuma cobrança no Asaas."
          onClick={() => setConfirming({ kind: 'localReceipt', item })}><Banknote size={14} /></button>}
      </span>;
    }
    return <span className="project-payments__actions">
      {item.has_tenka_link && ['pending', 'overdue'].includes(item.status) && <button type="button"
        className="panel-iconbtn fees__billing-icon" disabled={!isAdmin || busy}
        aria-label={`Copiar link Tenka — ${label}`} title="Copiar link de pagamento da Tenka"
        onClick={() => void copyTenkaLink(item)}><Copy size={14} /></button>}
      {item.payment_url && <>
        <a className="panel-iconbtn fees__billing-icon" href={item.payment_url}
          target="_blank" rel="noreferrer" aria-label={`Abrir cobrança — ${label}`} title="Abrir cobrança">
          <ExternalLink size={14} />
        </a>
        <button type="button" className="panel-iconbtn fees__billing-icon"
          aria-label={`Copiar link — ${label}`} title="Copiar link"
          onClick={() => void copyLink(item.payment_url)}><Copy size={14} /></button>
      </>}
      {item.sync_status === 'failed' && !item.asaas_payment_id && item.kind !== 'stage' && (
        <button type="button" className="panel-iconbtn fees__billing-icon"
          aria-label={`Tentar gerar cobrança novamente — ${label}`}
          title="Tentar gerar novamente: Pix à vista ou cartão em até 6x."
          disabled={!isAdmin || busy} onClick={() => void generateCharge(item)}><ReceiptText size={14} /></button>
      )}
      {['synced', 'failed'].includes(item.sync_status)
        && ['pending', 'overdue', 'failed'].includes(item.status)
        && (item.asaas_payment_id || item.external_reference?.includes(':checkout:')) && <>
        {item.asaas_payment_id && !item.external_reference?.includes(':checkout:') && <button type="button" className="panel-iconbtn fees__billing-icon"
          aria-label={`Registrar pagamento por fora — ${label}`} title="Registrar pagamento por fora"
          disabled={!isAdmin || busy} onClick={() => setConfirming({ kind: 'receipt', item })}><Banknote size={14} /></button>}
        {item.kind === 'stage' && <button type="button" className="panel-iconbtn fees__billing-icon"
          aria-label={`Corrigir cobrança — ${label}`} title="Cancelar e corrigir valor ou vencimento"
          disabled={!isAdmin || busy} onClick={() => setConfirming({ kind: 'correct', item })}><PencilLine size={14} /></button>}
        <button type="button" className="panel-iconbtn fees__billing-icon"
          aria-label={`Cancelar cobrança — ${label}`} title={!item.asaas_payment_id && item.external_reference?.includes(':checkout:') ? 'Cancelar Checkout' : 'Cancelar cobrança'}
          disabled={!isAdmin || busy} onClick={() => setConfirming({ kind: 'cancel', item })}><Trash2 size={14} /></button>
      </>}
      {item.provider_status === 'OVERDUE' && ['pending', 'overdue'].includes(item.status)
        && <small className="finance-warning" title="O Asaas marcou esta cobrança como vencida.">Vencida</small>}
      {item.sync_status === 'queued' && <small className="finance-warning">Sincronizando</small>}
      {item.sync_status === 'failed' && <small className="finance-warning" title={item.sync_error ?? ''}>Falha</small>}
    </span>;
  };

  const saveDate = async (item: ProjectPaymentRow) => {
    if (!dateValue) return;
    setBusyId(item.id);
    try {
      const result = item.virtual
        ? await finance.setDefaultProjectPayment(item.project_id, false, dateValue)
        : await finance.updateProjectPayment(item.id, { dueDate: dateValue });
      if (result.queued) {
        toast('success', 'Data adicionada e cobrança enviada para criação no Asaas.');
      } else if (result.billingIssue) {
        const messages: Record<string, string> = {
          'asaas-nao-configurado': 'Data salva. Configure o Asaas para gerar a cobrança.',
          'cliente-obrigatorio': 'Data salva. Associe um cliente para gerar a cobrança.',
          'cpf-cnpj-obrigatorio': 'Data salva. Cadastre o CPF/CNPJ para gerar a cobrança.',
        };
        toast('error', messages[result.billingIssue] ?? 'Data salva, mas a cobrança não foi gerada.');
      } else toast('success', 'Data do pagamento adicionada.');
      setDateEditorId(null);
      setDateValue('');
      await load();
    } catch (caught) {
      toast('error', caught instanceof Error ? caught.message : 'Não foi possível adicionar a data.');
    } finally {
      setBusyId(null);
    }
  };

  const renderDate = (item: ProjectPaymentRow) => {
    if (item.provider_status === 'CORRECTION_REQUIRED') {
      return <span className="finance-warning">Correção pendente</span>;
    }
    if (item.due_date) return <span className="fees__due">{formatDate(item.due_date)}</span>;
    if (dateEditorId === item.id) {
      return (
        <span className="project-payments__date-editor">
          <input className="panel-input" type="date" aria-label={`Data — ${item.name}`} value={dateValue} onChange={(event) => setDateValue(event.target.value)} />
          <button type="button" className="panel-iconbtn" aria-label={`Salvar data — ${item.name}`} disabled={!dateValue || busyId === item.id} onClick={() => void saveDate(item)}><Check size={13} /></button>
          <button type="button" className="panel-iconbtn" aria-label={`Cancelar data — ${item.name}`} onClick={() => { setDateEditorId(null); setDateValue(''); }}><X size={13} /></button>
        </span>
      );
    }
    return (
      <button type="button" className="project-payments__date-button" disabled={!isAdmin} onClick={() => { setDateEditorId(item.id); setDateValue(''); }}>
        <CalendarPlus size={13} /> Adicionar data
      </button>
    );
  };

  if (loading && payments.length === 0) return <p className="costs__empty">Carregando pagamentos dos projetos…</p>;
  if (error && payments.length === 0) return <p className="fees__payment-error" role="alert">Não foi possível consultar os pagamentos dos projetos.</p>;
  if (payments.length === 0) return <p className="costs__empty">Nenhum projeto com valor cadastrado.</p>;

  return (
    <>
      <div className="costs project-payments">
        {error && <p className="fees__payment-error" role="alert">A atualização falhou; os últimos dados carregados continuam visíveis.</p>}
        <ul className="costs__list project-payments__groups">
          {groups.map((group) => {
            const open = expanded.has(group.projectId);
            const onlyPayment = group.items[0];
            const allPaid = group.paidCount === group.items.length;
            return (
              <li key={group.projectId} className={`project-payments__group${allPaid ? ' is-paid' : ''}`}>
                <div className="project-payments__row project-payments__header">
                  {group.hasStages ? (
                    <button type="button" className={`project-payments__expand${open ? ' is-open' : ''}`} aria-expanded={open} aria-label={`${open ? 'Recolher' : 'Ver'} etapas — ${group.projectName}`} onClick={() => toggleExpanded(group.projectId)}><ChevronDown size={16} /></button>
                  ) : <span className="project-payments__expand-spacer" />}
                  <span className="fees__main">
                    <span className="fees__name">{group.projectName}</span>
                    {group.clientName && <small className="fees__client">{group.clientName}</small>}
                    {onlyPayment?.has_payment_plan_draft && <small className="project-payments__draft">Alterações em rascunho</small>}
                  </span>
                  {group.hasStages
                    ? <span className="project-payments__progress">{group.paidCount} de {group.items.length} etapas pagas</span>
                    : renderDate(onlyPayment)}
                  <span className="project-payments__total">
                    <span className="costs__amount">{formatCurrencyFromCents(group.totalCents)}</span>
                    <button type="button" className="project-payments__quick-add" disabled={!isAdmin} aria-label={`${group.hasStages ? 'Adicionar etapa' : 'Dividir valor'} — ${group.projectName}`} title={group.hasStages ? 'Abrir plano e adicionar outra etapa' : 'Dividir o valor do projeto'} onClick={() => openPlan(group)}><Plus size={13} /></button>
                  </span>
                  <span className={`project-payments__status is-${allPaid ? 'paid' : 'pending'}`}>
                    {allPaid ? 'Pago' : group.hasStages ? 'Em etapas'
                      : onlyPayment.provider_status === 'PARTIALLY_REFUNDED'
                        ? 'Estorno parcial' : STATUS_LABEL[onlyPayment.status]}
                  </span>
                  {group.hasStages ? (
                    <span className="project-payments__individual-hint">Individual</span>
                  ) : (
                    renderPaymentActions(onlyPayment, group.projectName)
                  )}
                </div>

                {group.hasStages && open && (
                  <ul className="project-payments__stages">
                    {group.items.map((item, index) => {
                      const paid = item.status === 'paid';
                      const editable = item.status === 'pending' || paid;
                      return (
                        <li key={item.id} className={`project-payments__row project-payments__stage${paid ? ' is-paid' : ''}`}>
                          <span className="project-payments__stage-index">{index + 1}</span>
                          <span className="fees__main">
                            <span className="fees__name">{item.name}</span>
                            {item.description && <small className="fees__client">{item.description}</small>}
                            {item.kind === 'installment' && <small className="project-payments__kind">Parcela programada</small>}
                            {item.kind === 'stage' && !item.due_date && <small className="project-payments__kind">Etapa sem vencimento</small>}
                          </span>
                          {renderDate(item)}
                          <span className="costs__amount">{formatCurrencyFromCents(item.amount_cents)}</span>
                          <span className={`project-payments__status is-${item.status}`}>
                            {item.provider_status === 'PARTIALLY_REFUNDED'
                              ? 'Estorno parcial' : STATUS_LABEL[item.status]}
                          </span>
                          {editable || item.sync_status !== 'local'
                            ? renderPaymentActions(item, `${group.projectName} — Etapa ${index + 1} de ${group.items.length} · ${item.name}`)
                            : <span className="project-payments__individual-hint">Ative o plano</span>}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>

        <div className="costs__total">
          <span>Pendente · {summary.pendingCount} lançamento{summary.pendingCount === 1 ? '' : 's'}{summary.paidCount > 0 && <small> · {summary.paidCount} pago{summary.paidCount === 1 ? '' : 's'}</small>}</span>
          <strong>{formatCurrencyFromCents(summary.pendingTotal)}</strong>
        </div>
      </div>

      {planEditor && (
        <ProjectPaymentPlanDrawer project={planEditor.project} appendStage={planEditor.appendStage}
          correctionPaymentId={planEditor.correctionPaymentId}
          onBack={() => setPlanEditor(null)} onClose={() => setPlanEditor(null)}
          onSaved={() => { setPlanEditor(null); void load(); }} />
      )}

      {consolidating && (
        <PanelOverlay
          variant="modal"
          labelledBy="consolidated-charge-title"
          onClose={() => { if (busyId !== consolidating.item.id) setConsolidating(null); }}
        >
          <div className="subscription-confirm">
            <div>
              <p className="panel-eyebrow">Cobrança · {consolidating.preview.client.name}</p>
              <h2 id="consolidated-charge-title">Existem pendências para este cliente</h2>
            </div>
            {!consolidating.preview.client.hasDocument ? (
              <p className="finance-warning">
                Cadastre o CPF/CNPJ do cliente antes de gerar a cobrança no Asaas.
              </p>
            ) : (
              <div className="subscription-confirm__impact">
                <strong>Escolha o que entra no link</strong>
                <p>
                  A cobrança completa inclui a cobrança atual e pendências anteriores do mesmo cliente
                  com vencimento até {formatDate(consolidating.dueDate)}.
                </p>
              </div>
            )}
            <div className="finance-table-wrap">
              <table className="finance-table">
                <thead><tr><th>Incluir</th><th>Item</th><th>Vencimento</th><th>Valor</th></tr></thead>
                <tbody>{consolidating.preview.items.map((candidate) => {
                  const key = `${candidate.kind}:${candidate.id}`;
                  const isTarget = candidate.kind === 'project_payment' && candidate.id === consolidating.item.id;
                  return (
                    <tr key={key}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`Incluir ${candidate.label}`}
                          checked={consolidating.selected.has(key)}
                          disabled={isTarget || !consolidating.preview.client.hasDocument}
                          onChange={(event) => setConsolidating((current) => {
                            if (!current) return current;
                            const next = new Set(current.selected);
                            if (event.target.checked) next.add(key);
                            else next.delete(key);
                            return { ...current, selected: next };
                          })}
                        />
                      </td>
                      <td>
                        <strong>{candidate.label}</strong>
                        {candidate.asaas_payment_id && <small> cobrança aberta no Asaas será substituída</small>}
                      </td>
                      <td>{formatDate(candidate.due_date)}</td>
                      <td>{formatCurrencyFromCents(candidate.amount_cents)}</td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
            <div className="costs__total">
              <span>Total selecionado</span>
              <strong>{formatCurrencyFromCents(consolidating.preview.items
                .filter((candidate) => consolidating.selected.has(`${candidate.kind}:${candidate.id}`))
                .reduce((sum, candidate) => sum + cents(candidate.amount_cents), 0))}</strong>
            </div>
            <div className="subscription-confirm__actions">
              <button type="button" className="panel-btn panel-btn--ghost"
                disabled={busyId === consolidating.item.id}
                onClick={() => setConsolidating(null)}>
                Voltar
              </button>
              <button type="button" className="panel-btn panel-btn--ghost"
                disabled={!consolidating.preview.client.hasDocument || busyId === consolidating.item.id}
                onClick={() => void createSingleCharge(consolidating.item)}>
                Somente esta cobrança
              </button>
              <button type="button" className="panel-btn"
                disabled={!consolidating.preview.client.hasDocument || busyId === consolidating.item.id}
                onClick={() => void createConsolidatedCharge(consolidating, 'selected')}>
                Gerar selecionados
              </button>
              <button type="button" className="panel-btn panel-btn--primary"
                disabled={!consolidating.preview.client.hasDocument || busyId === consolidating.item.id}
                onClick={() => void createConsolidatedCharge(consolidating, 'all')}>
                Gerar cobrança completa
              </button>
            </div>
          </div>
        </PanelOverlay>
      )}

      {confirming?.kind === 'receipt' && (
        <ConfirmDialog
          title="Registrar pagamento por fora"
          description={<>
            O Asaas vai dar esta cobrança por recebida e avisar o cliente. A Tenka
            só mostra como paga depois que o webhook confirmar.
          </>}
          details={[
            { label: 'Cobrança', value: confirming.item.name },
            { label: 'Projeto', value: confirming.item.project_name ?? '—' },
            { label: 'Valor', value: formatCurrencyFromCents(confirming.item.amount_cents) },
          ]}
          dateField={{ label: 'Data em que o dinheiro entrou', value: localIsoDate(), max: localIsoDate() }}
          warning="A Tenka não desfaz uma baixa manual: reverter exige o painel do Asaas. Seu nome fica no histórico do projeto."
          confirmLabel="Registrar pagamento"
          busy={busyId === confirming.item.id}
          onConfirm={(date) => void registerOutside(confirming.item, date)}
          onCancel={() => setConfirming(null)}
        />
      )}

      {confirming?.kind === 'localReceipt' && (
        <ConfirmDialog
          title="Marcar como pago"
          description="Marca esta etapa como paga somente na Tenka. Esta opção não cria, paga nem cancela cobrança no Asaas e não envia aviso ao cliente."
          details={[
            { label: 'Lançamento', value: confirming.item.name },
            { label: 'Projeto', value: confirming.item.project_name ?? '—' },
            { label: 'Valor', value: formatCurrencyFromCents(confirming.item.amount_cents) },
          ]}
          dateField={{ label: 'Data em que o dinheiro entrou', value: localIsoDate(), max: localIsoDate() }}
          warning="Use esta opção apenas quando não existir cobrança sincronizada no Asaas. Seu nome e a data ficam no histórico do projeto."
          confirmLabel="Marcar como pago"
          busy={busyId === confirming.item.id}
          onConfirm={(date) => void registerLocal(confirming.item, date)}
          onCancel={() => setConfirming(null)}
        />
      )}

      {confirming?.kind === 'cancelledReceipt' && (
        <ConfirmDialog
          title="Marcar cobrança cancelada como paga"
          description="Registra que o valor entrou por fora depois do cancelamento. A baixa fica somente na Tenka e não altera nada no Asaas."
          details={[
            { label: 'Etapa', value: confirming.item.name },
            { label: 'Projeto', value: confirming.item.project_name ?? '—' },
            { label: 'Valor', value: formatCurrencyFromCents(confirming.item.amount_cents) },
          ]}
          dateField={{ label: 'Data em que o dinheiro entrou', value: localIsoDate(), max: localIsoDate() }}
          textField={{ label: 'Motivo da baixa', placeholder: 'Ex.: cliente pagou por Pix após o cancelamento', minLength: 3 }}
          warning="A data, o motivo e o responsável ficam registrados no histórico do projeto."
          confirmLabel="Marcar como pago"
          busy={busyId === confirming.item.id}
          onConfirm={(date, reason) => void markCancelledPaid(confirming.item, date, reason)}
          onCancel={() => setConfirming(null)}
        />
      )}

      {confirming?.kind === 'regenerate' && (
        <ConfirmDialog
          title="Gerar novo Checkout"
          description="O Checkout cancelado não pode ser reaberto no Asaas. A Tenka cria um novo link para esta mesma etapa."
          details={[
            { label: 'Etapa', value: confirming.item.name },
            { label: 'Projeto', value: confirming.item.project_name ?? '—' },
            { label: 'Valor', value: formatCurrencyFromCents(confirming.item.amount_cents) },
          ]}
          dateField={{ label: 'Vencimento do novo Checkout', value: localIsoDate() }}
          textField={{ label: 'Motivo da nova cobrança', placeholder: 'Ex.: cliente solicitou um novo link', minLength: 3 }}
          warning="Será criado um novo Checkout. O link cancelado continua apenas no histórico."
          confirmLabel="Gerar novo Checkout"
          busy={busyId === confirming.item.id}
          onConfirm={(date, reason) => void regenerateCheckout(confirming.item, date, reason)}
          onCancel={() => setConfirming(null)}
        />
      )}

      {confirming?.kind === 'split' && (
        <ConfirmDialog
          title="Cancelar cobrança e dividir valor"
          description={<>
            Já existe uma cobrança aberta para este valor. Para dividir sem duplicar
            a dívida, a Tenka cancela primeiro a cobrança atual no Asaas e só depois
            libera as etapas para revisão.
          </>}
          details={[
            { label: 'Cobrança atual', value: confirming.item.name },
            { label: 'Projeto', value: confirming.item.project_name ?? '—' },
            { label: 'Valor atual', value: formatCurrencyFromCents(confirming.item.amount_cents) },
          ]}
          tone="danger"
          textField={{ label: 'Motivo da divisão', placeholder: 'Ex.: dividir em duas etapas', minLength: 3 }}
          warning="O link atual deixa de funcionar. Nenhuma nova cobrança é criada até você revisar e salvar as etapas."
          confirmLabel="Cancelar e dividir"
          busy={busyId === confirming.item.id}
          onConfirm={(_date, reason) => void cancelCharge(confirming.item, reason, true, true)}
          onCancel={() => setConfirming(null)}
        />
      )}

      {confirming?.kind === 'cancel' && (
        <ConfirmDialog
          title="Cancelar cobrança no Asaas"
          description={<>
            A cobrança é apagada no Asaas e o cliente para de recebê-la. A etapa
            fica registrada como cancelada, mas volta a ficar livre no plano: o
            valor dela deixa de ocupar o contrato e você pode removê-la ou
            substituí-la por uma nova etapa no editor do plano.
          </>}
          details={[
            { label: 'Cobrança', value: confirming.item.name },
            { label: 'Projeto', value: confirming.item.project_name ?? '—' },
            { label: 'Valor', value: formatCurrencyFromCents(confirming.item.amount_cents) },
          ]}
          tone="danger"
          textField={{ label: 'Motivo do cancelamento', placeholder: 'Ex.: cobrança duplicada', minLength: 3 }}
          confirmLabel="Cancelar cobrança"
          busy={busyId === confirming.item.id}
          onConfirm={(_date, reason) => void cancelCharge(confirming.item, reason)}
          onCancel={() => setConfirming(null)}
        />
      )}

      {confirming?.kind === 'correct' && (
        <ConfirmDialog
          title="Cancelar e corrigir cobrança"
          description={<>
            Primeiro a cobrança atual é cancelada no Asaas. Somente depois da
            confirmação o plano libera esta etapa para você ajustar o valor e
            escolher uma nova data. Nenhuma cobrança nova é criada antes disso.
          </>}
          details={[
            { label: 'Cobrança atual', value: confirming.item.name },
            { label: 'Projeto', value: confirming.item.project_name ?? '—' },
            { label: 'Valor atual', value: formatCurrencyFromCents(confirming.item.amount_cents) },
          ]}
          tone="danger"
          textField={{ label: 'Motivo da correção', placeholder: 'Ex.: pagamento renegociado em duas etapas', minLength: 3 }}
          warning="O link atual deixa de funcionar. O novo link só será gerado depois que você revisar e salvar o plano."
          confirmLabel="Cancelar e abrir correção"
          busy={busyId === confirming.item.id}
          onConfirm={(_date, reason) => void cancelCharge(confirming.item, reason, true)}
          onCancel={() => setConfirming(null)}
        />
      )}
    </>
  );
}
