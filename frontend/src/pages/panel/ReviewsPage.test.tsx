import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { ToastProvider } from '../../features/panel/ToastContext';
import ReviewsPage from './ReviewsPage';

const api = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api/client', () => ({ apiRequest: api }));
vi.mock('../../features/admin/useAdminBoardData', () => ({
  useAdminBoardData: () => ({ projects: [{ id: 'p1', name: 'Site', client_id: 'c1', client_name: 'Conta A' }], status: 'ready' }),
}));
const review = { id: 'v1', project_id: 'p1', project_name: 'Site', title: 'Primeira página', version: 1,
  description: 'Revise o título.', created_at: '2026-12-15T12:00:00Z', decision: null };
const mount = (portal: boolean) => render(<MemoryRouter><ToastProvider><ReviewsPage portal={portal} /></ToastProvider></MemoryRouter>);

beforeEach(() => {
  api.mockReset();
  api.mockResolvedValue({ reviews: [review] });
});

it('cliente precisa descrever o ajuste e confirmar antes de responder', async () => {
  mount(true);
  expect(api).toHaveBeenCalledWith('/me/reviews');
  expect(screen.queryByText('Nova entrega')).toBeNull();
  fireEvent.click(await screen.findByText('Primeira página'));
  fireEvent.click(screen.getByText('Pedir ajustes'));
  const confirm = screen.getByRole('button', { name: 'Confirmar pedido de ajustes' });
  expect(confirm).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Comentário'), { target: { value: 'Aumentar o título' } });
  expect(api).toHaveBeenCalledTimes(1);
  fireEvent.click(confirm);
  expect(api).toHaveBeenCalledWith('/me/reviews/v1/decision',
    { method: 'POST', body: { decision: 'changes', feedback: 'Aumentar o título' } });
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('gestão não publica por cima de uma revisão em aberto', async () => {
  mount(false);
  await screen.findByText('Primeira página');
  fireEvent.click(screen.getByText('Nova entrega'));
  fireEvent.change(screen.getByLabelText('Projeto e cliente'), { target: { value: 'p1' } });
  expect(screen.getByText(/aguardando resposta deste cliente/)).toBeInTheDocument();
  expect(screen.queryByText('Publicar no portal')).toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
});
