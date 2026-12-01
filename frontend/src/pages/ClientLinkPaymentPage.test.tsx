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
    fireEvent.click(screen.getByRole('button', { name: 'Pagar com Pix' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/finance/client-links/abc/choose'),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ method: 'pix' }) })));
    expect(await screen.findByRole('button', { name: /Copiar código Pix/ })).toBeInTheDocument();
  });
});
