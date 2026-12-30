import { apiRequest } from '../../lib/api/client';
import type {
  ProjectPaymentRow,
  ProjectRow,
  ProjectSubscriptionRow,
  SubscriptionPaymentRow,
} from '../../lib/supabase/database.types';

export interface FinanceQueueHealth {
  level: 'ok' | 'attention' | 'critical';
  reasons: string[];
  stalledOperations: number;
  exhaustedOperations: number;
  uncertainOperations: number;
  needsReviewEvents: number;
  stalledEvents: number;
  oldestPendingAt: string | null;
  lastWebhookAt: string | null;
}

export interface FinanceOverview {
  configured: boolean;
  environment: 'sandbox' | 'production';
  subscriptions: ProjectSubscriptionRow[];
  subscriptionPayments: SubscriptionPaymentRow[];
  projectPayments: ProjectPaymentRow[];
  queue?: FinanceQueueHealth;
}

export interface SubscriptionHistory {
  payments: Array<SubscriptionPaymentRow & { archived_at: string | null }>;
  total: number;
  page: number;
  pageSize: number;
}

export interface FinanceLedgerRow {
  id: string;
  origin: 'project' | 'subscription' | 'store' | 'consolidated' | 'asaas_direct';
  project_id: string | null;
  client_id: string | null;
  client_name: string;
  context_name: string;
  description: string;
  amount_cents: number;
  net_cents: number;
  due_date: string | null;
  paid_at: string | null;
  status: 'paid' | 'pending' | 'overdue' | 'refunded' | 'unreconciled' | 'other';
  provider: 'asaas' | 'mercadopago' | null;
  method: 'PIX' | 'CREDIT_CARD' | 'DEBIT_CARD' | 'BOLETO' | null;
  archived_at: string | null;
}

export interface FinanceLedger {
  month: string;
  rows: FinanceLedgerRow[];
  total: number;
  page: number;
  pageSize: number;
  summary: { planned_cents: number; receivable_cents: number;
    received_cents: number; store_received_cents: number; cost_cents: number;
    unreconciled_cents?: number };
}

export const fetchFinanceLedger = (filters: {
  month: string; client?: string; origin?: string; status?: string; page: number;
}) => apiRequest<FinanceLedger>('/admin/finance/ledger', { query: filters });

export const fetchSubscriptionHistory = (filters: {
  competence?: string; client?: string; status?: string; page: number;
}) => apiRequest<SubscriptionHistory>('/admin/finance/subscription-history', {
  query: filters,
});

/** Um webhook que chegou sem alvo reconhecido e parou esperando decisão. */
export interface AttentionEvent {
  id: string;
  provider_event_id: string;
  event_type: string;
  status: string;
  attempts: number;
  last_error: string | null;
  received_at: string;
  payment_id: string | null;
  payment_value: string | null;
  external_reference: string | null;
}

/** Uma operação que desistiu de tentar, ou cujo resultado ficou indefinido. */
export interface AttentionOperation {
  id: string;
  kind: string;
  status: string;
  attempts: number;
  last_error: string | null;
  created_at: string;
  project_name: string;
  payment_name: string | null;
}

export interface AttentionQueue {
  events: AttentionEvent[];
  operations: AttentionOperation[];
}

export interface ProjectFinance {
  configured: boolean;
  environment: 'sandbox' | 'production';
  project: ProjectRow & { cpf_cnpj?: string; asaas_customer_id?: string | null };
  subscription: ProjectSubscriptionRow | null;
  projectPayments: ProjectPaymentRow[];
  subscriptionPayments: SubscriptionPaymentRow[];
  hostingCheckout?: HostingCheckoutSession | null;
  subscriptionLink?: { url: string; method: 'pix' | 'card' | null;
    checkout_state: 'open' | 'creating' | 'ready' | 'uncertain';
    allowed_method?: 'pix' | 'card' | null;
    method_change_pending?: boolean; method_change_error?: string | null;
    first_due_date: string; description: string; mp_preapproval_id: string | null } | null;
  storeSubscriptions?: Array<{ id: string; project_id: string | null;
    description: string; amount_cents: number }>;
  paymentPlanDraft: PaymentPlanDraft | null;
}

export interface HostingCheckoutSession {
  id: string;
  project_id: string;
  subscription_id: string;
  status: 'queued' | 'active' | 'uncertain' | 'paid' | 'cancelled' | 'expired' | 'failed';
  amount_cents: number;
  first_due_date: string;
  checkout_url: string;
  expires_at: string | null;
  sync_error: string | null;
}

export interface ReconciliationRow {
  kind: 'subscription' | 'project_payment' | 'billing_batch';
  projectId: string | null;
  asaasPaymentId: string | null;
  localStatus: string | null;
  providerStatus: string | null;
  localAmountCents: number | null;
  providerAmountCents: number | null;
  divergence: 'none' | 'missing_local' | 'missing_provider' | 'status' | 'amount' | 'due_date' | 'multiple';
  details: { localDueDate?: string | null; providerDueDate?: string | null };
}

export interface ReconciliationResult {
  ranAt: string | null;
  rows: ReconciliationRow[];
  total: number;
  divergences: number;
  reconciled: number;
}

export type HistoricalReviewClassification =
  | 'paid_confirmed' | 'pending_confirmed' | 'overdue_confirmed'
  | 'needs_review' | 'future' | 'ignore';

export interface HistoricalReviewItem {
  id: string;
  kind: 'subscription' | 'project_payment';
  project_id: string;
  project_name: string;
  payment_name: string | null;
  competence: string;
  amount_cents: number;
  classification: HistoricalReviewClassification;
  asaas_payment_id: string | null;
  notes: string;
}

export interface HistoricalReviewResult {
  items: HistoricalReviewItem[];
  summary: Partial<Record<HistoricalReviewClassification, number>>;
}

export const fetchFinanceOverview = () =>
  apiRequest<FinanceOverview>('/admin/finance/overview');

export const fetchLatestReconciliation = () =>
  apiRequest<ReconciliationResult>('/admin/finance/reconciliation/latest');

export const runReconciliation = (dueDateFrom: string, dueDateTo: string) =>
  apiRequest<ReconciliationResult>('/admin/finance/reconciliation', {
    method: 'POST', body: { dueDateFrom, dueDateTo },
  });

export const fetchHistoricalReview = () =>
  apiRequest<HistoricalReviewResult>('/admin/finance/review');

export const classifyHistoricalReview = (
  id: string,
  classification: Exclude<HistoricalReviewClassification, 'needs_review'>,
) => apiRequest<{ item: HistoricalReviewItem }>(`/admin/finance/review/${id}`, {
  method: 'PATCH', body: { classification },
});

export const fetchProjectFinance = (projectId: string) =>
  apiRequest<ProjectFinance>(`/projects/${projectId}/finance`);

export const createSubscriptionLink = (projectId: string) =>
  apiRequest<{ url: string }>(`/projects/${projectId}/subscription/tenka-link`, { method: 'POST' });

export const changeSubscriptionMethod = (projectId: string, input: {
  method: 'pix' | 'card'; dueDate: string; reason: string;
}) => apiRequest<{ url: string }>(`/projects/${projectId}/subscription/change-method`, { method: 'POST', body: input });

export const cancelHostingCheckout = (projectId: string, reason: string) =>
  apiRequest<{ cancelled: true }>(`/projects/${projectId}/hosting-checkout/cancel`, {
    method: 'POST', body: { reason },
  });

export interface SubscriptionInput {
  amountCents: number;
  dueDay: number;
  serviceName?: string;
  nextDueDate?: string;
  billingType?: 'UNDEFINED' | 'BOLETO' | 'CREDIT_CARD' | 'PIX';
  activate: boolean;
  confirmPaidCompetence?: boolean;
  applyToCurrentPayment?: boolean;
}

export interface SubscriptionPreview {
  next: { amountCents: number; dueDate: string };
  current: null | {
    id: string; asaasPaymentId: string | null; status: string; amountCents: number; dueDate: string;
    willChange: boolean; nextAmountCents: number; nextDueDate: string; editable: boolean;
  };
}

export const saveSubscription = (projectId: string, input: SubscriptionInput) =>
  apiRequest<{ subscriptionId: string; queued: boolean }>(`/projects/${projectId}/subscription`, {
    method: 'PUT', body: input,
  });

export const previewSubscription = (
  projectId: string,
  input: Pick<SubscriptionInput, 'amountCents' | 'dueDay' | 'applyToCurrentPayment'>,
) => apiRequest<SubscriptionPreview>(`/projects/${projectId}/subscription/preview`, {
  method: 'POST', body: input,
});

export const subscriptionAction = (
  projectId: string,
  action: 'pause' | 'reactivate' | 'sync',
) => apiRequest(`/projects/${projectId}/subscription/${action}`, { method: 'POST' });

export const cancelSubscription = (projectId: string, confirmation: string) =>
  apiRequest(`/projects/${projectId}/subscription/cancel`, {
    method: 'POST', body: { confirmation },
  });

export const clearSubscription = (projectId: string) =>
  apiRequest<{ cleared: true; queued: boolean }>(`/projects/${projectId}/subscription/clear`, {
    method: 'POST',
  });

export interface PaymentPlanInput {
  status: 'active';
  payments: Array<{
    /** Ausente numa linha nova; presente, preserva a linha e o vínculo com o Asaas. */
    id?: string;
    name: string; description: string; amountCents: number; dueDate: string | null;
    kind: 'stage' | 'installment';
    installmentGroupId: string | null;
    installmentNumber: number | null;
    installmentCount: number | null;
    groupLabel: string;
    paid?: boolean;
  }>;
}

export interface PaymentPlanDraftRow {
  id?: string;
  name: string;
  description: string;
  amountCents: number | null;
  dueDate: string | null;
  kind: 'stage' | 'installment';
  installmentGroupId: string | null;
  installmentNumber: number | null;
  installmentCount: number | null;
  groupLabel: string;
  paid?: boolean;
}

export interface PaymentPlanDraft {
  payments: PaymentPlanDraftRow[];
  updatedAt: string;
}

export const savePaymentPlan = (projectId: string, input: PaymentPlanInput) =>
  apiRequest<{ ok: true; queuedCount: number; billingIssues: string[] }>(`/projects/${projectId}/payment-plan`, {
    method: 'PUT', body: input,
  });

export const savePaymentPlanDraft = (projectId: string, payments: PaymentPlanDraftRow[]) =>
  apiRequest<{ saved: true; updatedAt: string }>(`/projects/${projectId}/payment-plan/draft`, {
    method: 'PUT', body: { payments },
  });

export const updateProjectPayment = (
  paymentId: string,
  input: { status?: ProjectPaymentRow['status']; dueDate?: string | null; notes?: string; receiptUrl?: string; paymentDate?: string },
) => apiRequest<{ payment: ProjectPaymentRow; queued?: boolean; billingIssue?: string | null }>(`/project-payments/${paymentId}`, {
  method: 'PATCH', body: input,
});

export const createProjectCharge = (paymentId: string) =>
  apiRequest<{ queued: true; dueDate: string }>(`/project-payments/${paymentId}/charge`, { method: 'POST' });

export const createProjectPaymentLink = (paymentId: string) =>
  apiRequest<{ url: string }>(`/project-payments/${paymentId}/tenka-link`, { method: 'POST' });

export type ConsolidatedChargeItem = {
  kind: 'subscription' | 'project_payment';
  id: string;
  project_id: string;
  project_name: string;
  client_name: string;
  label: string;
  amount_cents: number;
  due_date: string;
  status: string;
  source: string;
  asaas_payment_id: string | null;
  payment_url: string;
  billing_type: string;
  already_in_batch: boolean;
  is_target: boolean;
};

export interface ConsolidatedChargePreview {
  client: { id: string; name: string; cpfCnpj: string; hasDocument: boolean };
  target: { kind: 'project_payment'; id: string };
  items: ConsolidatedChargeItem[];
  totalCents: number;
}

export const previewConsolidatedProjectCharge = (paymentId: string, dueDate: string) =>
  apiRequest<ConsolidatedChargePreview>(
    `/project-payments/${paymentId}/consolidated-charge/preview`,
    { query: { dueDate } },
  );

export const createConsolidatedProjectCharge = (
  paymentId: string,
  dueDate: string,
  items: Array<{ kind: 'subscription' | 'project_payment'; id: string }>,
) => apiRequest<{ queued: true; batchId: string; amountCents: number; itemCount: number }>(
  `/project-payments/${paymentId}/consolidated-charge`,
  { method: 'POST', body: { dueDate, items } },
);

export const cancelProjectCharge = (
  paymentId: string, reason: string, prepareCorrection = false,
) =>
  apiRequest<{ queued: true }>(`/project-payments/${paymentId}/cancel-charge`, {
    method: 'POST', body: { reason, prepareCorrection },
  });

export const cancelProjectCheckout = (
  paymentId: string, reason: string, prepareCorrection = false,
) =>
  apiRequest<{ cancelled: true; readyForEdit: boolean }>(`/project-payments/${paymentId}/checkout/cancel`, {
    method: 'POST', body: { reason, prepareCorrection },
  });

export const registerProjectPaymentOutside = (paymentId: string, paymentDate: string) =>
  apiRequest<{ queued: true; intentId: string; awaitingWebhook: true }>(
    `/project-payments/${paymentId}/receive-in-cash`,
    { method: 'POST', body: { paymentDate } },
  );

export const markCancelledProjectPaymentPaid = (
  paymentId: string, paymentDate: string, reason: string,
) => apiRequest<{ payment: ProjectPaymentRow }>(
  `/project-payments/${paymentId}/cancelled/mark-paid`,
  { method: 'POST', body: { paymentDate, reason } },
);

export const regenerateCancelledProjectCheckout = (
  paymentId: string, dueDate: string, reason: string,
) => apiRequest<{ queued: true; dueDate: string }>(
  `/project-payments/${paymentId}/cancelled/regenerate-checkout`,
  { method: 'POST', body: { dueDate, reason } },
);

export const setDefaultProjectPayment = (
  projectId: string, paid: boolean, dueDate?: string | null, paymentDate?: string,
) =>
  apiRequest<{ payment: ProjectPaymentRow; queued: boolean; billingIssue: string | null; dueDate: string | null }>(`/projects/${projectId}/project-payment`, {
    method: 'PUT', body: {
      paid, ...(dueDate !== undefined ? { dueDate } : {}),
      ...(paymentDate ? { paymentDate } : {}),
    },
  });

export const createDefaultProjectCharge = (projectId: string) =>
  apiRequest<{ payment: ProjectPaymentRow; queued: boolean; billingIssue: string | null; dueDate: string }>(
    `/projects/${projectId}/project-payment`,
    { method: 'PUT', body: { paid: false, generateCharge: true } },
  );

export type ServiceFrequency = 'once' | 'monthly' | 'quarterly' | 'semiannual' | 'annual';
export type ClientServiceStatus = 'draft' | 'active' | 'paused' | 'ended' | 'archived';

/** Item enxuto usado nas previsões mensais do Financeiro. */
export interface ClientServiceLite {
  id?: string;
  project_id: string;
  name?: string;
  amount_cents: number;
  frequency: ServiceFrequency;
  first_due_date: string;
  status?: Extract<ClientServiceStatus, 'draft' | 'active' | 'paused'>;
  /** Só acompanhamento: aparece a receber, sem cobrança automática no provedor. */
  tracking_only?: boolean;
  next_due_date?: string;
}

const SERVICE_INTERVAL_MONTHS: Record<ServiceFrequency, number> = {
  once: 0, monthly: 1, quarterly: 3, semiannual: 6, annual: 12,
};

export function serviceCountsInCompetence(service: ClientServiceLite, competence: string): boolean {
  // Serviço pausado não entra em previsão nenhuma.
  if (service.status === 'paused') return false;
  const firstMonth = service.first_due_date.slice(0, 7);
  if (!/^\d{4}-\d{2}$/.test(firstMonth) || firstMonth > competence) return false;
  const [year, month] = competence.split('-').map(Number);
  const [startYear, startMonth] = firstMonth.split('-').map(Number);
  const elapsed = (year! - startYear!) * 12 + month! - startMonth!;
  const interval = SERVICE_INTERVAL_MONTHS[service.frequency];
  return interval === 0 ? elapsed === 0 : elapsed >= 0 && elapsed % interval === 0;
}

export interface ClientServiceRow {
  id: string;
  project_id: string;
  name: string;
  description: string;
  amount_cents: number;
  frequency: ServiceFrequency;
  billing_type: 'UNDEFINED' | 'BOLETO' | 'CREDIT_CARD' | 'PIX';
  due_day: number;
  next_due_date: string;
  status: ClientServiceStatus;
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClientRecurringBilling {
  dueDay: number;
  billingType: 'BOLETO' | 'CREDIT_CARD' | 'PIX';
}

export interface CardAuthorizationSummary {
  authorization: null | {
    id: string;
    status: 'authorized' | 'revoked' | 'replaced';
    card_brand: string;
    card_last_four: string;
    authorized_at: string;
    authorized_limit_cents: number;
    term_version: string;
    revoked_at: string | null;
  };
  authorizationCurrent: boolean;
  linkRequired: boolean;
  latestLink: null | {
    id: string;
    status: 'active' | 'used' | 'revoked';
    state: 'active' | 'expired' | 'used' | 'revoked';
    expires_at: string;
    created_at: string;
    url: string | null;
  };
  linkIssue: 'assinatura-fixa-existente' | 'cobranca-recorrente-nao-configurada'
    | 'criptografia-de-token-nao-configurada' | null;
  nextCharge: null | { due_date: string; amount_cents: number };
  sandboxOnly: boolean;
}

export interface ClientServicePreview {
  billing: ClientRecurringBilling;
  dueDate: string;
  currentAmountCents: number;
  newServiceAmountCents: number;
  totalAmountCents: number;
  currentAvailable: boolean;
  emitted: boolean;
}

export interface ClientServiceInput {
  name: string;
  description?: string;
  amountCents: number;
  frequency: ServiceFrequency;
  startMode: 'next' | 'current' | 'scheduled';
  startDate?: string;
  activate?: boolean;
}

/** Serviços dos projetos vivos usados na receita realizada ou prevista. */
export const fetchActiveClientServices = (options: { includeDrafts?: boolean; includePaused?: boolean } = {}) =>
  apiRequest<{ services: ClientServiceLite[] }>('/admin/finance/client-services', { query: {
    ...(options.includeDrafts ? { includeDrafts: 'true' } : {}),
    ...(options.includePaused ? { includePaused: 'true' } : {}),
  } }).then((d) => d.services);

/** Ativa/pausa a mensalidade em modo só acompanhamento (sem cobrança automática). */
export const setSubscriptionTracking = (projectId: string, active: boolean) =>
  apiRequest<{ active: boolean }>(`/projects/${projectId}/subscription/tracking`, { method: 'POST', body: { active } });

export const fetchProjectServices = (projectId: string) =>
  apiRequest<{
    services: ClientServiceRow[];
    billing: ClientRecurringBilling | null;
    billingConfigured: boolean;
  }>(`/projects/${projectId}/services`);

export const createProjectService = (projectId: string, input: ClientServiceInput) =>
  apiRequest<{ id: string }>(`/projects/${projectId}/services`, { method: 'POST', body: input });

export const updateProjectService = (
  serviceId: string,
  input: Partial<Pick<ClientServiceInput, 'name' | 'description' | 'amountCents' | 'frequency'>>
    & { reason?: string },
) => apiRequest<{ saved: true }>(`/services/${serviceId}`, { method: 'PATCH', body: input });

export const configureProjectRecurringBilling = (projectId: string, input: ClientRecurringBilling) =>
  apiRequest<{ billing: ClientRecurringBilling; rebasedServiceCount: number }>(`/projects/${projectId}/recurring-billing`, {
    method: 'PUT', body: input,
  });

export const fetchProjectCardAuthorization = (projectId: string) =>
  apiRequest<CardAuthorizationSummary>(`/projects/${projectId}/card-authorization`);

export const createProjectCardAuthorizationLink = (projectId: string) =>
  apiRequest<{ url: string; expiresAt: string }>(`/projects/${projectId}/card-authorization-links`, {
    method: 'POST',
  });

export const revokeProjectCardAuthorization = (projectId: string, reason: string) =>
  apiRequest<{ revoked: true }>(`/projects/${projectId}/card-authorization/revoke`, {
    method: 'POST', body: { reason },
  });

export const previewProjectService = (
  projectId: string,
  input: Pick<ClientServiceInput, 'amountCents' | 'frequency' | 'startMode' | 'startDate'> & { serviceId?: string },
) => apiRequest<ClientServicePreview>(`/projects/${projectId}/services/preview`, { method: 'POST', body: input });

export const transitionProjectService = (
  serviceId: string,
  action: 'pause' | 'reactivate' | 'end' | 'archive',
  reason?: string,
) => apiRequest<{ status: ClientServiceStatus }>(`/services/${serviceId}/transition`, {
  method: 'POST', body: { action, ...(reason ? { reason } : {}) },
});

export const fetchFinanceQueue = () =>
  apiRequest<{ queue: FinanceQueueHealth }>('/admin/finance/queue').then((data) => data.queue);

export const fetchAttentionQueue = () =>
  apiRequest<AttentionQueue>('/admin/finance/queue/attention');

export const retryWebhookEvent = (id: string) =>
  apiRequest<{ queued: true }>(`/admin/finance/webhook-events/${id}/retry`, { method: 'POST' });

export const discardWebhookEvent = (id: string, notes: string) =>
  apiRequest<{ discarded: true }>(`/admin/finance/webhook-events/${id}/discard`, {
    method: 'POST', body: { notes },
  });

export const retryFinanceOperation = (id: string) =>
  apiRequest<{ queued: true }>(`/admin/finance/operations/${id}/retry`, { method: 'POST' });

export const discardFinanceOperation = (id: string, notes: string) =>
  apiRequest<{ discarded: true }>(`/admin/finance/operations/${id}/discard`, {
    method: 'POST', body: { notes },
  });

/** Cobrança do Asaas que não nasceu na Tenka (Pix direto, cobrança manual, assinatura externa). */
export interface ExternalPayment {
  asaas_payment_id: string;
  kind: 'pix_direct' | 'manual_charge' | 'external_subscription';
  asaas_subscription_id: string | null;
  payer_name: string;
  payer_document: string;
  payer_email: string;
  client_id: string | null;
  client_name: string | null;
  client_match: 'asaas_customer' | 'document' | null;
  project_id: string | null;
  project_name: string | null;
  description: string;
  value_cents: number;
  provider_status: string;
  due_date: string | null;
  payment_date: string | null;
  invoice_url: string | null;
}

export const fetchExternalPayments = () =>
  apiRequest<{ items: ExternalPayment[] }>('/finance/external-payments');

const externalAction = (id: string, action: string, body?: Record<string, unknown>) =>
  apiRequest(`/finance/external-payments/${encodeURIComponent(id)}/${action}`, { method: 'POST', body });

export const linkExternalPayment = (id: string, clientId: string, projectId: string | null) =>
  externalAction(id, 'link', { clientId, projectId });
export const createClientFromExternalPayment = (id: string) =>
  apiRequest<{ clientId: string }>(`/finance/external-payments/${encodeURIComponent(id)}/create-client`, { method: 'POST' });
export const archiveExternalPayment = (id: string, note: string) => externalAction(id, 'archive', { note });
export const cancelExternalPayment = (id: string, note: string) => externalAction(id, 'cancel', { note });

export interface ContactSuggestion { id: string; client_id: string; client_name: string; email: string; created_at: string }
export const fetchContactSuggestions = () =>
  apiRequest<{ items: ContactSuggestion[] }>('/finance/contact-suggestions');
export const resolveContactSuggestion = (id: string, action: 'save' | 'discard') =>
  apiRequest(`/finance/contact-suggestions/${id}/${action}`, { method: 'POST' });

/** O que um pagamento recebido fora da Tenka pode explicar no cadastro do cliente. */
export interface ReconcileContext {
  paymentDate: string | null;
  projects: Array<{ id: string; name: string; archived: boolean; value_cents: number; without_stages: boolean;
    paid_cents: number; open_cents: number }>;
  openStages: Array<{ id: string; project_id: string; project_name: string; name: string;
    amount_cents: number; due_date: string | null; status: string; issued: boolean;
    /** Etapa cancelada com outro Pix de mesmo valor nas pendências. */
    matching_pix_date?: string | null }>;
  openMonths: Array<{ id: string; project_id: string; project_name: string; competence: string; item_name: string;
    amount_cents: number; due_date: string | null; status: string; issued: boolean }>;
  paidStages: Array<{ id: string; project_id: string; project_name: string; name: string;
    amount_cents: number; paid_on: string | null }>;
  paidMonths: Array<{ id: string; project_id: string; project_name: string; competence: string; item_name: string;
    amount_cents: number; paid_on: string | null }>;
  subscriptions: Array<{ id: string; project_id: string; project_name: string;
    amount_cents: number; service_name: string; managed: boolean }>;
  services: Array<{ id: string; project_id: string; name: string; amount_cents: number;
    frequency: string; next_due_date: string }>;
}

export interface ReconcileLine {
  kind: 'existing' | 'settled' | 'created' | 'service' | 'other' | 'credit' | 'ignored';
  updateSubscription?: boolean; subscriptionDescription?: string;
  serviceName?: string; frequency?: 'once' | 'monthly' | 'quarterly' | 'semiannual' | 'annual';
  remainder?: 'open' | 'paid_before' | 'waived'; remainderPaidOn?: string;
  projectPaymentId?: string; subscriptionPaymentId?: string;
  subscriptionId?: string; competence?: string; projectId?: string;
  amountCents: number; note?: string;
}

export const startProjectFromExternalPayment = (id: string, projectId: string, surplusDecision?: 'credit' | 'ignored') =>
  apiRequest<{ paidCents: number; remainingCents: number }>(
    `/finance/external-payments/${encodeURIComponent(id)}/start-project`, { method: 'POST', body: { projectId, surplusDecision } });
/** Desfaz a conciliação: os registros voltam ao estado de antes e o pagamento volta a "a conciliar". */
export const undoExternalReconciliation = (id: string) =>
  apiRequest(`/finance/external-payments/${encodeURIComponent(id)}/undo`, { method: 'POST' });
export const fetchReconcileContext = (id: string, clientId: string) =>
  apiRequest<ReconcileContext>(`/finance/external-payments/${encodeURIComponent(id)}/context`, { query: { clientId } });
export const reconcileExternalPayment = (id: string, clientId: string, lines: ReconcileLine[]) =>
  apiRequest(`/finance/external-payments/${encodeURIComponent(id)}/reconcile`, { method: 'POST', body: { clientId, lines } });

/** Novo valor total do projeto sem mexer no que já foi pago ou emitido. */
export const adjustProjectValue = (projectId: string, valueCents: number) =>
  apiRequest<{ valueCents: number }>(`/projects/${projectId}/adjust-value`, { method: 'POST', body: { valueCents } });

// --- Link de cobrança do cliente (várias cobranças de um cliente num link) ---

export interface ClientLinkCandidate {
  key: string; projectId: string; projectName: string; kind: 'stage' | 'monthly' | 'service';
  description: string; amountCents: number; dueDate: string | null; toCreate: boolean;
  /** Já está num link aberto sem escolha (AAAA-MM-DD): ao gerar este, aquele é revogado. */
  inOpenLink?: string;
  /** Parcela de Pix parcelado que o cliente já escolheu (em quantas vezes). */
  planInstallments?: number;
}

export interface ClientLinkEvent { kind: string; detail: Record<string, unknown>; at: string }

export interface ClientLinkSummary {
  id: string; url: string; status: 'open' | 'paid' | 'revoked'; method: 'pix' | 'card' | null;
  checkout_state: string; total_cents: number; created_at: string; chosen_at: string | null;
  paid_at: string | null; revoked_at: string | null; client_id: string; client_name: string;
  installments: number | null; installment_day: number | null; max_installments: number;
  auto: boolean; sent_at: string | null; due_date: string | null; opened: boolean;
  items: Array<{ description: string; amountCents: number }>;
  events: ClientLinkEvent[];
}

/** Cobrança em aberto que não pode entrar num link novo, com o motivo. */
/** Etapa já paga que a equipe pode mostrar no link (ex.: sinal de entrada). Só exibição. */
export interface ClientLinkPaid { key: string; projectId: string; projectName: string; description: string;
  amountCents: number; paidOn: string | null }
export interface ClientLinkExcluded { projectName: string; description: string; amountCents: number; dueDate: string | null; reason: string }

export const fetchClientLinkCandidates = (clientId: string) =>
  apiRequest<{ items: ClientLinkCandidate[]; excluded: ClientLinkExcluded[]; paid?: ClientLinkPaid[]; cardFeeBps: number }>(
    '/admin/finance/client-links/candidates', { query: { clientId } });
export const fetchClientLinks = () =>
  apiRequest<{ links: ClientLinkSummary[] }>('/admin/finance/client-links').then((d) => d.links);
export const createClientLink = (clientId: string, items: string[], maxInstallments: number, paidItems: string[] = []) =>
  apiRequest<{ id: string; url: string }>('/admin/finance/client-links', { method: 'POST',
    body: { clientId, items, maxInstallments, paidItems } });
export const revokeClientLink = (id: string) =>
  apiRequest(`/admin/finance/client-links/${id}/revoke`, { method: 'POST' });

export interface ExternalCredit { available: boolean; provider_status: string; id: string; asaas_payment_id: string; project_id: string;
  client_id: string; client_name: string; project_name: string; amount_cents: number; remaining_cents: number }
export interface ExternalCreditTarget { id: string; project_id: string; label: string;
  amount_cents: number; kind: 'project' | 'subscription' }
export interface ExternalCreditApplication { id: string; credit_allocation_id: string;
  amount_cents: number; created_at: string; target_name: string }
export const fetchExternalCredits = () =>
  apiRequest<{ items: ExternalCredit[]; targets: ExternalCreditTarget[];
    applications: ExternalCreditApplication[] }>('/finance/credits');
export const applyExternalCredit = (id: string, target: { projectPaymentId?: string;
  subscriptionPaymentId?: string; amountCents: number }) =>
  apiRequest(`/finance/credits/${id}/apply`, { method: 'POST', body: target });
export const undoExternalCreditApplication = (id: string) =>
  apiRequest(`/finance/credits/applications/${id}/undo`, { method: 'POST' });
