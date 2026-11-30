import { env, hasAsaas } from '../env';

const BASE_URL = {
  sandbox: 'https://api-sandbox.asaas.com/v3',
  production: 'https://api.asaas.com/v3',
} as const;

export class AsaasError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!hasAsaas) throw new AsaasError('Integração Asaas não configurada.', 503);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), env.asaasTimeoutMs);
  try {
    const response = await fetch(`${BASE_URL[env.asaasEnvironment]}${path}`, {
      ...init,
      signal: controller.signal,
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        access_token: env.asaasApiKey,
        'User-Agent': 'Tenka Admin Finance',
        ...init.headers,
      },
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const errors = Array.isArray(body.errors)
        ? body.errors.map((item) => (item as { description?: string }).description).filter(Boolean)
        : [];
      const reset = Number(response.headers.get('ratelimit-reset'));
      throw new AsaasError(
        errors.join(' ') || `Asaas respondeu HTTP ${response.status}.`,
        response.status,
        body,
        Number.isFinite(reset) && reset >= 0 ? reset : undefined,
      );
    }
    return body as T;
  } catch (error) {
    if (error instanceof AsaasError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new AsaasError('Tempo esgotado ao comunicar com o Asaas.', 504);
    }
    throw new AsaasError(error instanceof Error ? error.message : 'Falha ao comunicar com o Asaas.', 502);
  } finally {
    clearTimeout(timeout);
  }
}

export interface AsaasCustomer {
  id: string;
  name: string;
  externalReference?: string;
}

export interface AsaasSubscription {
  id: string;
  status: string;
  nextDueDate: string;
  value: number;
  billingType: string;
  externalReference?: string;
  deleted?: boolean;
}

export interface AsaasPayment {
  id: string;
  status: string;
  billingType: string;
  value: number;
  dueDate: string;
  invoiceUrl?: string;
  bankSlipUrl?: string;
  externalReference?: string;
  subscription?: string;
  installment?: string;
  installmentNumber?: number;
  checkoutSession?: string;
  deleted?: boolean;
  netValue?: number;
  creditDate?: string;
  refunds?: Array<Record<string, unknown>>;
}

export interface AsaasCheckout {
  id: string;
  link?: string;
}

export interface AsaasCardToken {
  creditCardToken: string;
}

export interface AsaasPixQrCode {
  encodedImage: string;
  payload: string;
  expirationDate: string;
}

export interface AsaasNotification {
  id: string;
  customer: string;
  enabled: boolean;
  emailEnabledForCustomer: boolean;
  smsEnabledForCustomer: boolean;
  phoneCallEnabledForCustomer: boolean;
  whatsappEnabledForCustomer: boolean;
  event: string;
  scheduleOffset?: number;
}

export interface AsaasPage<T> {
  data: T[];
  hasMore?: boolean;
  totalCount?: number;
}

export const asaas = {
  async findCustomer(externalReference: string): Promise<AsaasCustomer | null> {
    const page = await request<AsaasPage<AsaasCustomer>>(
      `/customers?externalReference=${encodeURIComponent(externalReference)}&limit=1`,
    );
    return page.data[0] ?? null;
  },
  createCustomer(input: { name: string; cpfCnpj: string; email?: string; mobilePhone?: string; externalReference: string }) {
    return request<AsaasCustomer>('/customers', { method: 'POST', body: JSON.stringify(input) });
  },
  updateCustomer(id: string, input: { name: string; cpfCnpj: string; email?: string; mobilePhone?: string; externalReference: string }) {
    return request<AsaasCustomer>(`/customers/${encodeURIComponent(id)}`, {
      method: 'PUT', body: JSON.stringify(input),
    });
  },
  getCustomer(id: string) {
    return request<AsaasCustomer & { cpfCnpj?: string; email?: string }>(
      `/customers/${encodeURIComponent(id)}`);
  },
  listCustomerNotifications(id: string) {
    return request<AsaasPage<AsaasNotification>>(
      `/customers/${encodeURIComponent(id)}/notifications`,
    );
  },
  updateCustomerNotifications(
    customer: string,
    notifications: Array<{
      id: string;
      enabled: boolean;
      emailEnabledForCustomer: boolean;
      smsEnabledForCustomer: boolean;
      phoneCallEnabledForCustomer: boolean;
      whatsappEnabledForCustomer: boolean;
    }>,
  ) {
    return request<{ notifications: AsaasNotification[] }>('/notifications/batch', {
      method: 'PUT', body: JSON.stringify({ customer, notifications }),
    });
  },
  async findSubscription(externalReference: string): Promise<AsaasSubscription | null> {
    const page = await request<AsaasPage<AsaasSubscription>>(
      `/subscriptions?externalReference=${encodeURIComponent(externalReference)}&limit=10`,
    );
    // Uma assinatura cancelada continua listada pelo Asaas. Reaproveitá-la
    // faria a reativação escrever numa recorrência morta, então ela é ignorada
    // e o worker cria uma nova.
    return page.data.find((subscription) => !subscription.deleted) ?? null;
  },
  createSubscription(input: Record<string, unknown>) {
    return request<AsaasSubscription>('/subscriptions', { method: 'POST', body: JSON.stringify(input) });
  },
  updateSubscription(id: string, input: Record<string, unknown>) {
    return request<AsaasSubscription>(`/subscriptions/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    });
  },
  getSubscription(id: string) {
    return request<AsaasSubscription>(`/subscriptions/${encodeURIComponent(id)}`);
  },
  deleteSubscription(id: string) {
    return request<{ deleted: boolean; id: string }>(`/subscriptions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  listSubscriptionPayments(id: string, offset = 0, limit = 100) {
    const params = new URLSearchParams({ offset: String(offset), limit: String(limit) });
    return request<AsaasPage<AsaasPayment>>(
      `/subscriptions/${encodeURIComponent(id)}/payments?${params.toString()}`,
    );
  },
  listInstallmentPayments(id: string) {
    return request<AsaasPage<AsaasPayment>>(
      `/installments/${encodeURIComponent(id)}/payments`,
    );
  },
  async findPayment(externalReference: string): Promise<AsaasPayment | null> {
    const page = await request<AsaasPage<AsaasPayment>>(
      `/payments?externalReference=${encodeURIComponent(externalReference)}&limit=10`,
    );
    // Esta busca é a proteção contra cobrança duplicada: o worker a consulta
    // antes de criar. Uma cobrança cancelada continua listada, e reaproveitá-la
    // devolveria um boleto morto ao cliente — como já acontece em
    // `findSubscription`, a apagada é ignorada e o worker emite outra.
    return page.data.find((payment) => !payment.deleted) ?? null;
  },
  getPayment(id: string) {
    return request<AsaasPayment>(`/payments/${encodeURIComponent(id)}`);
  },
  listPayments(input: { dueDateFrom: string; dueDateTo: string; offset?: number; limit?: number }) {
    const params = new URLSearchParams({
      'dueDate[ge]': input.dueDateFrom,
      'dueDate[le]': input.dueDateTo,
      offset: String(input.offset ?? 0),
      limit: String(input.limit ?? 100),
    });
    return request<AsaasPage<AsaasPayment>>(`/payments?${params.toString()}`);
  },
  createPayment(input: Record<string, unknown>) {
    return request<AsaasPayment>('/payments', { method: 'POST', body: JSON.stringify(input) });
  },
  tokenizeCreditCard(input: Record<string, unknown>) {
    return request<AsaasCardToken>('/creditCard/tokenizeCreditCard', {
      method: 'POST', body: JSON.stringify(input),
    });
  },
  createCheckout(input: Record<string, unknown>) {
    return request<AsaasCheckout>('/checkouts', { method: 'POST', body: JSON.stringify(input) });
  },
  cancelCheckout(id: string) {
    return request<{ id: string; status?: string }>(`/checkouts/${encodeURIComponent(id)}/cancel`, {
      method: 'POST',
    });
  },
  updatePayment(id: string, input: Record<string, unknown>) {
    return request<AsaasPayment>(`/payments/${encodeURIComponent(id)}`, {
      method: 'PUT', body: JSON.stringify(input),
    });
  },
  deletePayment(id: string) {
    return request<{ deleted: boolean; id: string }>(`/payments/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  getPixQrCode(id: string) {
    return request<AsaasPixQrCode>(`/payments/${encodeURIComponent(id)}/pixQrCode`);
  },
  receivePaymentInCash(
    id: string,
    input: { paymentDate: string; value: number; notifyCustomer: boolean },
  ) {
    return request<AsaasPayment>(`/payments/${encodeURIComponent(id)}/receiveInCash`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
};
