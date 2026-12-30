import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { RemindersManager } from './RemindersManager';

const saved = { id: 'r1', name: 'Resumo da manhã', cadence: 'daily', weekdays: [1], localTime: '08:00', timeZone: 'America/Sao_Paulo',
  sectionKeys: ['agenda'], targetGroupJid: null, targetGroupName: null, enabled: false };
const api = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock('../panel/gestao', () => ({ gestaoV2: true }));
vi.mock('../whatsapp/whatsappService', () => ({ fetchGroups: () => Promise.resolve([]) }));
vi.mock('../../lib/api/client', () => ({ apiRequest: api.request, ApiError: class extends Error {} }));

it('mostra a lista primeiro, edita na gaveta e protege o que não foi salvo', async () => {
  api.request.mockImplementation((path: string) => Promise.resolve(path.endsWith('history') ? { deliveries: [] } : { reminders: [saved] }));
  render(<RemindersManager />);
  fireEvent.click(await screen.findByRole('button', { name: 'Editar' }));
  const name = screen.getByLabelText('Nome');
  expect(name).toHaveValue('Resumo da manhã');
  fireEvent.change(name, { target: { value: 'Resumo da tarde' } });
  fireEvent.click(screen.getByRole('button', { name: 'Cancelar edição' }));
  expect(screen.getByText('Descartar alterações?')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Continuar editando' }));
  fireEvent.click(screen.getByRole('button', { name: 'Salvar rascunho' }));
  await vi.waitFor(() => expect(screen.queryByLabelText('Nome')).toBeNull());
  expect(api.request).toHaveBeenCalledWith('/internal-reminders/r1', expect.objectContaining({
    method: 'PUT', body: expect.objectContaining({ name: 'Resumo da tarde' }) }));
});

it('não confunde falha com lista vazia', async () => {
  api.request.mockRejectedValue(new Error('offline'));
  render(<RemindersManager />);
  expect(await screen.findByText(/Não foi possível carregar os lembretes/)).toBeInTheDocument();
  expect(screen.queryByText('Nenhum lembrete configurado.')).toBeNull();
});
