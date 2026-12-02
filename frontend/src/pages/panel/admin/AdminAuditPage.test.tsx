import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '../../../lib/api/client';
import AdminAuditPage from './AdminAuditPage';

vi.mock('../../../lib/api/client', () => ({ apiRequest: vi.fn() }));

const record = {
  id: 'evt-1', occurredAt: '2026-12-01T12:00:00.000Z', area: 'diarias', action: 'generated',
  entityType: 'daily_task', entityId: 'task-1', entityLabel: 'Reunião semanal',
  origin: 'system', actorId: null, actorName: null, responsibleId: 'user-1', responsibleName: 'Victor',
  status: 'success', quantity: 2, expectedQuantity: 2, correlationId: 'run-1',
  operationKey: 'series-1:2026-12-01', repeatCount: 2, attempt: 1, errorCode: null, metadata: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiRequest).mockResolvedValue({ events: [record], nextCursor: null });
});

describe('registro de auditoria', () => {
  it('mostra origem, resultado e repetição comprovada; filtra e abre os detalhes', async () => {
    render(<MemoryRouter><AdminAuditPage /></MemoryRouter>);
    expect(await screen.findByText('Reunião semanal')).toBeInTheDocument();
    expect(screen.getByText('2 registros da mesma operação')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Ver detalhes: Ocorrência gerada/ }));
    expect(screen.getByText('run-1')).toBeInTheDocument();
    expect(screen.getByText('series-1:2026-12-01')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Resultado'), { target: { value: 'failed' } });
    fireEvent.change(screen.getByLabelText('Repetições'), { target: { value: 'true' } });
    fireEvent.click(screen.getByRole('button', { name: 'Filtrar' }));
    await waitFor(() => expect(apiRequest).toHaveBeenLastCalledWith('/admin/audit-events',
      expect.objectContaining({ query: expect.objectContaining({ status: 'failed', suspicious: 'true', limit: 30 }) })));
  });

  it('distingue erro de lista vazia', async () => {
    vi.mocked(apiRequest).mockRejectedValueOnce(new Error('offline'));
    render(<MemoryRouter><AdminAuditPage /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar');
    expect(screen.queryByText('Nenhum evento encontrado para os filtros selecionados.')).not.toBeInTheDocument();
  });
});
