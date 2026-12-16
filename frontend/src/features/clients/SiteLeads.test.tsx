import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { SiteLeads } from './SiteLeads';
import * as service from './siteLeadsService';

vi.mock('./siteLeadsService', async (original) => ({
  ...(await original<typeof service>()), fetchSiteLeads: vi.fn(), updateSiteLead: vi.fn(),
}));
vi.mock('../panel/ToastContext', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('../../lib/api/events', () => ({ subscribeRealtime: () => () => {} }));

const lead: service.SiteLead = {
  id: 'l1', source: 'whatsapp', name: 'Maria', email: '', phone: '5511911111111', message: 'Quero um site [N01-B]',
  page_path: '', origin_code: 'N01', channel: 'B', status: 'novo', value_cents: null, loss_reason: '',
  created_at: '2026-12-16T12:00:00Z',
};
const fetchMock = vi.mocked(service.fetchSiteLeads);
const updateMock = vi.mocked(service.updateSiteLead);

beforeEach(() => { vi.clearAllMocks(); updateMock.mockResolvedValue({ ok: true }); });

it('mostra a página e o canal de origem e muda a etapa', async () => {
  fetchMock.mockResolvedValue({ leads: [lead], unidentified: 2 });
  render(<SiteLeads />);
  expect(await screen.findByText('Sites para climatização')).toBeInTheDocument();
  expect(screen.getByText(/^Busca · /)).toBeInTheDocument();
  expect(screen.getByText(/sem código de página/)).toHaveTextContent('2 pessoas escreveram');
  fireEvent.change(screen.getByLabelText('Etapa de Maria'), { target: { value: 'qualificado' } });
  await waitFor(() => expect(updateMock).toHaveBeenCalledWith('l1', { status: 'qualificado' }));
});

it('guarda o valor da venda em centavos', async () => {
  fetchMock.mockResolvedValue({ leads: [{ ...lead, status: 'venda' }], unidentified: 0 });
  render(<SiteLeads />);
  const input = await screen.findByLabelText('Valor da venda de Maria');
  fireEvent.change(input, { target: { value: 'R$ 650' } });
  fireEvent.blur(input);
  await waitFor(() => expect(updateMock).toHaveBeenCalledWith('l1', { status: 'venda', valueCents: 65000 }));
});

it('avisa quando não consegue carregar', async () => {
  fetchMock.mockRejectedValue(new Error('fora'));
  render(<SiteLeads />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Falha ao carregar');
});
