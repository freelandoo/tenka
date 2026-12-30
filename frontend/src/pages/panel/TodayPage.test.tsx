import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import TodayPage from './TodayPage';

const mocks = vi.hoisted(() => ({ admin: true, fetchLedger: vi.fn(), settle: vi.fn(), toast: vi.fn() }));
vi.mock('../../features/auth/AuthContext', () => ({
  useAuth: () => ({ isAdmin: mocks.admin, profile: { id: 'me' } }),
}));
vi.mock('../../features/panel/ToastContext', () => ({ useToast: () => ({ toast: mocks.toast }) }));
vi.mock('../../features/admin/useAdminBoardData', () => ({
  useAdminBoardData: () => ({
    status: 'ready', profiles: [],
    projects: [
      { id: 'a', name: 'Projeto ativo', status: 'inicio', due_date: '2026-12-30' },
      { id: 'b', name: 'Projeto entregue', status: 'finalizado', due_date: '2026-12-01' },
    ],
  }),
}));
vi.mock('../../features/dailies/hooks/useToday', () => ({ useToday: () => '2026-12-29' }));
vi.mock('../../features/dailies/hooks/useDailies', () => ({
  useDailies: () => ({
    status: 'ready', settle: mocks.settle,
    taskById: new Map([
      ['1', { id: '1', title: 'Revisar', day: '2026-12-28', row_key: 'planejamento', assignee_id: 'me' }],
      ['2', { id: '2', title: 'Apresentar', day: '2026-12-29', row_key: 'planejamento', assigned_to_team: true }],
      ['3', { id: '3', title: 'Editar', day: '2026-12-29', row_key: 'planejamento', assignee_id: 'other' }],
    ]),
  }),
}));
vi.mock('../../features/finance/financeService', () => ({ fetchFinanceLedger: mocks.fetchLedger }));
vi.mock('../../features/panel/AttentionBox', () => ({ AttentionBox: () => null }));
vi.mock('../../lib/api/events', () => ({ subscribeRealtime: () => () => {} }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin = true;
  mocks.fetchLedger.mockResolvedValue({ summary: { received_cents: 10000, receivable_cents: 35000 } });
});

const mount = () => render(<MemoryRouter><TodayPage /></MemoryRouter>);

it('leva ao histórico da mesma categoria e exclui projetos entregues', async () => {
  mount();
  const link = await screen.findByRole('link', { name: /A receber no mês.*350,00/ });
  expect(link).toHaveAttribute('href', '/painel/admin/financeiro?aba=history&status=receivable');
  expect(screen.getByText('Projeto ativo')).toBeInTheDocument();
  expect(screen.queryByText('Projeto entregue')).toBeNull();
});

it('mantém a agenda utilizável se o financeiro falhar', async () => {
  mocks.fetchLedger.mockRejectedValueOnce(new Error('offline'));
  mount();
  fireEvent.click(await screen.findByText('Atualizar valores indisponíveis'));
  expect(await screen.findByRole('link', { name: /Recebido no mês.*100,00/ })).toBeInTheDocument();
  expect(screen.getByText('Revisar')).toBeInTheDocument();
});

it('mostra tarefas coletivas, permite trocar de recorte e não consulta o financeiro da equipe', async () => {
  mocks.admin = false;
  mocks.settle.mockResolvedValue({ ok: true });
  mount();
  expect(mocks.fetchLedger).not.toHaveBeenCalled();
  expect(screen.getByText('Apresentar')).toBeInTheDocument();
  expect(screen.queryByText('Editar')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Equipe' }));
  expect(screen.getByText('Editar')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Concluir Revisar' }));
  expect(mocks.settle).toHaveBeenCalledWith(['1'], { action: 'done' });
  await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalledWith('success', 'Diária concluída.'));
});
