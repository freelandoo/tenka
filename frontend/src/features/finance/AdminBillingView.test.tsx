import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AdminBillingView } from './AdminBillingView';
import * as finance from './financeService';

vi.mock('./financeService', () => ({
  fetchFinanceOverview: vi.fn(),
  fetchSubscriptionHistory: vi.fn(),
  fetchLatestReconciliation: vi.fn(),
  fetchHistoricalReview: vi.fn(),
  fetchAttentionQueue: vi.fn(),
}));
vi.mock('../../lib/api/events', () => ({ subscribeRealtime: () => () => {} }));
vi.mock('../panel/ToastContext', () => ({ useToast: () => ({ toast: vi.fn() }) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(finance.fetchFinanceOverview).mockResolvedValue({
    configured: true, environment: 'sandbox', subscriptions: [],
    subscriptionPayments: [], projectPayments: [],
  });
  vi.mocked(finance.fetchLatestReconciliation).mockResolvedValue(null as never);
  vi.mocked(finance.fetchHistoricalReview).mockResolvedValue({ items: [] } as never);
  vi.mocked(finance.fetchAttentionQueue).mockResolvedValue({ events: [], operations: [] });
  vi.mocked(finance.fetchSubscriptionHistory).mockResolvedValue({
    payments: [{
      id: 'old-payment', project_id: 'archived-project', project_name: 'Site antigo',
      client_name: 'Cliente antigo', competence: '2024-05-01', amount_cents: 9900,
      due_date: '2024-05-10', payment_date: null, paid_at: '2024-05-10T12:00:00Z',
      client_payment_date: null, received_at: '2024-05-10T12:00:00Z',
      status: 'legacy_paid', source: 'manual', billing_type: null,
      archived_at: '2025-01-01T00:00:00Z',
    }] as finance.SubscriptionHistory['payments'],
    total: 1, page: 1, pageSize: 50,
  });
});

describe('histórico de mensalidades', () => {
  it('mostra pagamento antigo de projeto arquivado sem inventar o método', async () => {
    render(<AdminBillingView />);
    expect(await screen.findByText('Site antigo')).toBeInTheDocument();
    expect(screen.getByText('Cliente antigo · Arquivado')).toBeInTheDocument();
    expect(screen.getAllByText('Pago manualmente')).toHaveLength(2);
    expect(screen.getByText('Não identificado')).toBeInTheDocument();
  });

  it('consulta o mês e o cliente escolhidos no servidor', async () => {
    render(<AdminBillingView />);
    fireEvent.change(screen.getByLabelText('Mês'), { target: { value: '2024-05' } });
    fireEvent.change(screen.getByLabelText('Cliente'), { target: { value: 'Cliente antigo' } });
    await waitFor(() => expect(finance.fetchSubscriptionHistory).toHaveBeenCalledWith({
      competence: '2024-05', client: 'Cliente antigo', status: undefined, page: 1,
    }));
  });
});
