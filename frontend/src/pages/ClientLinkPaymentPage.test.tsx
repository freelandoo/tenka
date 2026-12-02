import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ClientLinkPaymentPage from './ClientLinkPaymentPage';

vi.mock('../tabloid/TabloidHeader', () => ({ default: () => null }));
vi.mock('../seo/useSeo', () => ({ useNoindex: () => {} }));

const link = {
  client: 'Leonardo', totalCents: 39000, status: 'open', method: null, checkoutState: 'open', pix: null,
  checkoutUrl: null, missing: [],
  items: [{ description: 'Hidrovap · Etapa 2', amountCents: 25000, paid: false },
    { description: 'Hidrovap · Domínio 11/2026', amountCents: 14000, paid: false }],
};

afterEach(() => { vi.restoreAllMocks(); });

describe('página do link de cobrança do cliente', () => {
  it('mostra os itens e o total e envia a escolha de Pix', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) =>
      new Response(JSON.stringify(init?.method === 'POST'
        ? { ...link, method: 'pix', pix: { paymentUrl: 'https://asaas.test/i/1', pixPayload: '000201' } } : link)));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Hidrovap · Etapa 2')).toBeInTheDocument();
    expect(screen.getByText('Total').parentElement).toHaveTextContent(/390/);
    fireEvent.click(screen.getByRole('button', { name: 'Pix à vista' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/finance/client-links/abc/choose'),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ method: 'pix' }) })));
    expect(await screen.findByRole('button', { name: /Copiar código Pix/ })).toBeInTheDocument();
  });

  it('Pix parcelado: mostra as parcelas, o Pix da que está pronta e quando sai o das próximas', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      ...link, method: 'pix', plan: { installments: 2, day: 10 }, schedule: [
        { description: 'Hidrovap · Parcela 1/2', dueDate: '2026-12-10', amountCents: 19500, paid: false,
          pix: { paymentUrl: 'https://asaas.test/i/1', pixPayload: '000201' }, pixFrom: '2026-12-03' },
        { description: 'Hidrovap · Parcela 2/2', dueDate: '2027-01-10', amountCents: 19500, paid: false, pix: null, pixFrom: '2027-01-03' },
      ] })));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Seus pagamentos')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copiar código Pix/ })).toBeInTheDocument();
    expect(screen.getByText(/Pix disponível a partir de 03\/01\/2027/)).toBeInTheDocument();
  });

  it('depois de pago oferece os próximos meses e liga o Pix do serviço a cada vencimento', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      ...link, status: 'paid', method: 'card', recurring: {
        monthly: [{ subscriptionId: 's1', description: 'Hidrovap · Hospedagem', amountCents: 10000, state: 'tracking', url: null }],
        services: [{ serviceId: 'd1', name: 'Domínio', frequency: 'annual', amountCents: 8000, nextDue: '2027-11-18', pixEachDue: false }],
      } })));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Próximos meses')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Escolher Pix todo mês ou cartão automático' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Receber o Pix a cada vencimento' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/finance/client-links/abc/service-pix'),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ serviceId: 'd1' }) })));
  });

  it('Pix sendo gerado: barra de progresso até o Pix ficar pronto', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ ...link, method: 'pix', checkoutState: 'creating', pix: null })));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    const bar = await screen.findByRole('progressbar', { name: 'Gerando seu Pix…' });
    expect(Number(bar.getAttribute('aria-valuenow'))).toBeLessThan(100);
    expect(screen.getByText(/Não feche esta página/)).toBeInTheDocument();
  });

  it('cartão escolhido sem querer: volta para escolher Pix', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      new Response(JSON.stringify(String(url).endsWith('/reset-method') ? link
        : { ...link, method: 'card', checkoutState: 'ready', checkoutUrl: 'https://mp.test/checkout/1' })));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'Continuar para o cartão' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Voltar e escolher outra forma/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/finance/client-links/abc/reset-method'),
      expect.objectContaining({ method: 'POST' })));
    expect(await screen.findByRole('button', { name: 'Pix à vista' })).toBeInTheDocument();
  });

  it('Pix pronto: pode voltar para escolher cartão', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      new Response(JSON.stringify(String(url).endsWith('/reset-method') ? link
        : { ...link, method: 'pix', pix: { paymentUrl: 'https://asaas.test/i/1', pixPayload: '000201' } })));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: /Voltar e escolher outra forma \(cartão\)/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/reset-method'),
      expect.objectContaining({ method: 'POST' })));
    expect(await screen.findByRole('button', { name: 'Cartão de crédito' })).toBeInTheDocument();
  });
});
