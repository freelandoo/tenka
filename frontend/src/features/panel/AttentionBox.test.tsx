import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AttentionBox } from './AttentionBox';

const mocks = vi.hoisted(() => ({ collections: vi.fn() }));
vi.mock('../clients/clientsService', () => ({ fetchClientAttention: () => Promise.resolve({ missingDocumentCount: 0 }) }));
vi.mock('../clients/siteLeadsService', () => ({ fetchSiteLeads: () => Promise.resolve({ leads: [{ status: 'novo' }, { status: 'ganho' }] }) }));
vi.mock('../collections/collectionsService', () => ({ fetchCollections: mocks.collections }));
vi.mock('../../lib/api/client', () => ({ apiRequest: () => Promise.resolve({ reviews: [
  { id: '3', project_id: 'a', decision: null }, { id: '2', project_id: 'a', decision: 'changes' },
  { id: '1', project_id: 'b', decision: 'changes' },
] }) }));

it('conta só o que pede ação e nunca mostra falha como zero', async () => {
  mocks.collections.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue([{ sentAt: null, bucket: 'hoje' }, { sentAt: null, bucket: 'mes' }, { sentAt: 'x', bucket: 'hoje' }]);
  render(<MemoryRouter><AttentionBox /></MemoryRouter>);
  expect(await screen.findByRole('link', { name: '1 contato novo para responder' })).toBeInTheDocument();
  // O projeto "a" já recebeu versão nova depois do ajuste: só "b" conta.
  expect(screen.getByRole('link', { name: '1 entrega com ajuste pedido' })).toBeInTheDocument();
  expect(screen.queryByText(/sem CPF/)).toBeNull();
  expect(screen.queryByText('Nada pendente agora.')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Não consultei cobranças/ }));
  expect(await screen.findByRole('link', { name: '1 cobrança para avisar' }))
    .toHaveAttribute('href', '/painel/atendimento?aba=cobrancas');
});
