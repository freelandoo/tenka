import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { gestaoV2 } from '../../../features/panel/gestao';
import AdminFinancePage from './AdminFinancePage';
import * as finance from '../../../features/finance/financeService';

vi.mock('../../../features/admin/useAdminBoardData', () => ({
  useAdminBoardData: () => ({ status: 'ready', projects: [], profiles: [], refresh: vi.fn() }),
}));
vi.mock('../../../features/projects/components/CarteiraView', () => ({
  CarteiraView: () => <div data-testid="carteira">Carteira e extrato</div>,
}));
vi.mock('../../../features/finance/FinanceLedgerView', () => ({
  FinanceLedgerView: () => <div data-testid="recebimentos">Recebimentos e cobranças</div>,
}));
vi.mock('../../../features/finance/financeService', () => ({
  fetchFinanceQueue: vi.fn(), fetchExternalPayments: vi.fn(async () => ({ items: [] })),
  fetchContactSuggestions: vi.fn(async () => ({ items: [] })),
}));
vi.mock('../../../features/finance/FinancePendingView', () => ({
  FinancePendingView: () => <div data-testid="pendencias">Pendências</div>,
}));
vi.mock('../../../features/finance/clientLinks/ClientLinksView', () => ({ ClientLinksView: () => null }));
vi.mock('../../../features/finance/ExternalCreditsView', () => ({ ExternalCreditsView: () => null }));
vi.mock('../../../lib/api/events', () => ({ subscribeRealtime: () => () => {} }));

const fetchQueue = vi.mocked(finance.fetchFinanceQueue);

const queue = (over: Partial<finance.FinanceQueueHealth> = {}): finance.FinanceQueueHealth => ({
  level: 'ok', reasons: [], stalledOperations: 0, exhaustedOperations: 0,
  uncertainOperations: 0, needsReviewEvents: 0, stalledEvents: 0,
  oldestPendingAt: null, lastWebhookAt: null, ...over,
});

beforeEach(() => {
  fetchQueue.mockReset();
  fetchQueue.mockResolvedValue(queue());
});

function renderPayments() {
  render(<MemoryRouter initialEntries={['/painel/admin/financeiro?aba=payments']}><AdminFinancePage /></MemoryRouter>);
}

const area = (label: string, old: string) => gestaoV2
  ? screen.getByRole('button', { name: label }) : screen.getByRole('tab', { name: old });

describe('AdminFinancePage', () => {
  it('abre a visão de pagamentos e troca para o histórico em uma aba própria', () => {
    renderPayments();

    const carteira = screen.getByTestId('carteira');
    expect(carteira).toBeInTheDocument();
    expect(screen.queryByTestId('recebimentos')).not.toBeInTheDocument();
    expect(screen.queryByText('Integração, assinaturas e últimas mensalidades')).toBeNull();
    fireEvent.click(area('Movimentações', 'Histórico financeiro'));
    expect(screen.getByTestId('recebimentos')).toBeInTheDocument();
    expect(screen.queryByTestId('carteira')).not.toBeInTheDocument();
    fireEvent.click(area('A conferir', 'Pendências'));
    expect(screen.getByTestId('pendencias')).toBeInTheDocument();
    fireEvent.click(area('A receber', 'Visão de pagamentos'));
    expect(screen.getByTestId('carteira')).toBeInTheDocument();
  });

  it.each([['links', 'A receber', 'Links de cobrança'], ['credits', 'A conferir', 'Créditos'], ['pending', 'A conferir', 'Pendências']])(
    'o endereço antigo ?aba=%s cai na área certa', (aba, name, tab) => {
      if (!gestaoV2) return;
      render(<MemoryRouter initialEntries={['/painel/admin/financeiro?aba=' + aba]}><AdminFinancePage /></MemoryRouter>);
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-current', 'page');
      expect(screen.getByRole('tab', { name: tab })).toHaveAttribute('aria-selected', 'true');
    });

  it('não mostra alerta quando a fila está saudável', async () => {
    renderPayments();
    await waitFor(() => expect(fetchQueue).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('mostra o aviso da integração sem botão para a fila técnica', async () => {
    fetchQueue.mockResolvedValue(queue({
      level: 'critical', exhaustedOperations: 2,
      reasons: ['2 operação(ões) desistiram após todas as tentativas.'],
    }));
    renderPayments();

    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('2 operação(ões) desistiram após todas as tentativas.');
    expect(notice).not.toHaveClass('finance-alert--critical');
    expect(screen.queryByRole('button', { name: 'Abrir a fila de atenção' })).toBeNull();
  });
});
