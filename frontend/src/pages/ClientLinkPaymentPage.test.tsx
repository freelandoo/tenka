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

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('página do link de cobrança do cliente', () => {
  it('mostra os itens e o total e envia a escolha de Pix', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) =>
      new Response(JSON.stringify(init?.method === 'POST'
        ? { ...link, method: 'pix', pix: { paymentUrl: 'https://asaas.test/i/1', pixPayload: '000201' } } : link)));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Hidrovap · Etapa 2')).toBeInTheDocument();
    expect(screen.getByText('Total').parentElement).toHaveTextContent(/390/);
    fireEvent.click(screen.getByRole('button', { name: 'Gerar Pix à vista' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/finance/client-links/abc/choose'),
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ method: 'pix' }) })));
    expect(await screen.findByRole('button', { name: /Copiar código Pix/ })).toBeInTheDocument();
  });

  it('primeira tela: como funciona, itens por projeto, valores de cada forma, dia do vencimento e cartão automático', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
    const full = { ...link, totalCents: 71000,
      items: [{ description: 'RH · Etapa final', label: 'Etapa final', project: 'RH', kind: 'stage', dueDate: '2026-12-10',
        period: null, amountCents: 65000, paid: false },
      { description: 'RH · Hospedagem 12/2026', label: 'Hospedagem 12/2026', project: 'RH', kind: 'monthly',
        dueDate: '2026-12-10', period: '2026-12', amountCents: 6000, paid: false }],
      options: { pix: { totalCents: 71000 }, pixInstallments: [],
        card: { feeBps: 498, feeCents: 3407, totalCents: 68407, installments: [
          { count: 1, firstCents: 68407, otherCents: 68407, totalCents: 68407 },
          { count: 6, firstCents: 11402, otherCents: 11401, totalCents: 68407 }] } },
      nextMonths: { monthly: [{ project: 'RH', name: 'Hospedagem', amountCents: 6000 }], services: [],
        dueDay: 10, dayFixed: false, days: [5, 10, 15, 20] } };
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(full)));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Como funciona')).toBeInTheDocument();
    expect(screen.getByText(/Hospedagem: R\$ 60 por mês\. Vence todo dia 10/)).toBeInTheDocument();
    expect(screen.getByText('1 Pix de R$ 710. Projeto R$ 650 + Hospedagem 12/2026 R$ 60.')).toBeInTheDocument();
    expect(screen.getByText('Só Hospedagem: R$ 60 por mês, todo dia 10.')).toBeInTheDocument();
    expect(screen.getByText('Mensalidade de dezembro/2026 · vence 10/12/2026')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Pix à vista/ }).closest('label')).toHaveTextContent("R$ 710");
    fireEvent.click(screen.getByRole('button', { name: 'Dia 20' }));
    const card = screen.getByRole('radio', { name: /Cartão de crédito/ });
    expect(card.closest('label')).toHaveTextContent(/R\$ 684,07o projeto/);
    expect(card.closest('label')).toHaveTextContent(/só sobre o projeto/);
    fireEvent.click(card);
    fireEvent.click(screen.getByRole('button', { name: /^6x/ }));
    // Cartão em 2 passos: projeto em até 6x; hospedagem no cartão automático, já a partir de dezembro.
    expect(screen.getByText('Projeto no cartão: R$ 684,07 (projeto R$ 650 + taxa R$ 34,07). 6x de R$ 114,01 na fatura.')).toBeInTheDocument();
    expect(screen.getByText('Hospedagem no cartão automático: R$ 60 todo dia 20, a partir de dezembro/2026.')).toBeInTheDocument();
    const months = screen.getByRole('list', { name: 'Quanto você paga em cada mês' }).querySelectorAll('li');
    expect(months).toHaveLength(7);
    expect(months[0]).toHaveTextContent(/Parcela 1\/6 do cartão R\$ 114,02 \+ Hospedagem \(automático\) R\$ 60R\$ 174,02/);
    expect(months[1]).toHaveTextContent(/Parcela 2\/6 do cartão R\$ 114,01 \+ Hospedagem R\$ 60R\$ 174,01/);
    expect(months[6]).toHaveTextContent(/Só HospedagemR\$ 60\/mês/);
    expect(screen.getByText('É só mandar mensagem no grupo. A gente desativa na hora.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar para o cartão' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/abc/choose'),
      expect.objectContaining({ body: JSON.stringify({ method: 'card', dueDay: 20 }) })));
  });

  it('Pix parcelado com hospedagem: projeto em 3x e a hospedagem somada mês a mês', async () => {
    const page = { ...link, totalCents: 40000, installments: { max: 6, days: [5, 10, 15, 20] },
      items: [{ description: 'MFE · Restante', label: 'Site 3D — Restante', project: 'MFE', kind: 'stage', dueDate: null,
        period: null, amountCents: 34000, paid: false },
      { description: 'MFE · Hospedagem 12/2026', label: 'Hospedagem 12/2026', project: 'MFE', kind: 'monthly',
        dueDate: '2026-12-10', period: '2026-12', amountCents: 6000, paid: false }],
      options: { pix: { totalCents: 40000 }, pixInstallments: [
        { count: 2, firstCents: 17000, otherCents: 17000, totalCents: 34000 },
        { count: 3, firstCents: 11334, otherCents: 11333, totalCents: 34000 }],
      card: { feeBps: 498, feeCents: 1693, totalCents: 41693, installments: [
        { count: 1, firstCents: 41693, otherCents: 41693, totalCents: 41693 }] } },
      nextMonths: { monthly: [{ project: 'MFE', name: 'Hospedagem', amountCents: 6000 }], services: [],
        dueDay: 10, dayFixed: false, days: [5, 10, 15, 20] } };
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => new Response(JSON.stringify(
      String(url).includes('/installments') ? { schedule: [
        { number: 1, dueDate: '2026-12-05', amountCents: 11334 }, { number: 2, dueDate: '2027-01-10', amountCents: 11333 },
        { number: 3, dueDate: '2027-02-10', amountCents: 11333 }] } : page)));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText('Site 3D — Restante')).toBeInTheDocument();
    const split = screen.getByRole('radio', { name: /Pix parcelado/ });
    expect(split.closest('label')).toHaveTextContent(/R\$ 173,33por mês, em 3x/);
    fireEvent.click(split);
    fireEvent.click(screen.getByRole('button', { name: /^3x/ }));
    expect(screen.getByText('1 Pix de R$ 173,34: parcela 1/3 R$ 113,34 + Hospedagem 12/2026 R$ 60.')).toBeInTheDocument();
    expect(screen.getByText(/Todo dia 10, 1 cobrança só: parcela R\$ 113,33 \+ Hospedagem R\$ 60 = R\$ 173,33/)).toBeInTheDocument();
    const months = (await screen.findByRole('list', { name: 'Quanto você paga em cada mês' })).querySelectorAll('li');
    expect([...months].map((m) => m.textContent)).toEqual([
      'Dezembro/2026Parcela 1/3 R$ 113,34 + Hospedagem 12/2026 R$ 60R$ 173,34',
      'Janeiro/2027Parcela 2/3 R$ 113,33 + Hospedagem R$ 60R$ 173,33',
      'Fevereiro/2027Parcela 3/3 R$ 113,33 + Hospedagem R$ 60R$ 173,33',
      'A partir de março/2027Só HospedagemR$ 60/mês']);
  });

  it('já pago marcado pela equipe: aparece no projeto, com valor do projeto e quanto falta', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ...link, totalCents: 40000,
      items: [{ description: 'MFE · Restante', label: 'Restante', project: 'MFE', kind: 'stage', dueDate: '2026-12-10',
        period: null, amountCents: 34000, paid: false },
      { description: 'MFE · Hospedagem 12/2026', label: 'Hospedagem 12/2026', project: 'MFE', kind: 'monthly',
        dueDate: '2026-12-10', period: '2026-12', amountCents: 6000, paid: false }],
      paidBefore: [{ project: 'MFE', label: 'Entrada', amountCents: 6000, paidOn: '2026-11-23' }] })));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText(/✓ Entrada/)).toBeInTheDocument();
    expect(screen.getByText('Já pago em 23/11/2026')).toBeInTheDocument();
    expect(screen.getByText(/MFE: valor do projeto R\$ 400/)).toHaveTextContent('Já pago R$ 60 · falta R$ 340');
    expect(screen.getByText('Total a pagar agora').parentElement).toHaveTextContent('R$ 400');
  });

  it('cartão escolhido: passo 1 pagar o projeto e passo 2 ativar a hospedagem no cartão automático', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      ...link, method: 'card', checkoutState: 'ready', checkoutUrl: 'https://mp.test/checkout/1', totalCents: 35782,
      cardRecurring: [{ url: '/mensalidade/tok', description: 'Hospedagem', amountCents: 6000, firstDue: '2026-12-10', chosen: false }] })));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByRole('link', { name: 'Pagar agora' })).toHaveAttribute('href', 'https://mp.test/checkout/1');
    expect(screen.getByText(/R\$ 60 todo mês, a partir de 10\/12\/2026/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ativar agora' })).toHaveAttribute('href', '/mensalidade/tok');
    expect(screen.queryByRole('button', { name: /Voltar e escolher/ })).not.toBeInTheDocument();
  });

  it('Pix parcelado escolhido: Pix de hoje, próximas parcelas e sem voltar para outra forma', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({
      ...link, method: 'pix', totalCents: 17334, plan: { installments: 3, day: 10 }, schedule: null,
      pix: { paymentUrl: 'https://asaas.test/i/1', pixPayload: '000201' },
      upcoming: [{ description: 'Parcela 2/3', dueDate: '2027-01-10', amountCents: 11333, paid: false }] })));
    render(<MemoryRouter initialEntries={['/pagar/abc']}><Routes>
      <Route path="/pagar/:token" element={<ClientLinkPaymentPage />} /></Routes></MemoryRouter>);
    expect(await screen.findByText(/Pix de hoje: R\$ 173,34/)).toBeInTheDocument();
    expect(screen.getByRole('list', { name: 'Próximas parcelas' })).toHaveTextContent(/Parcela 2\/3Vence 10\/01\/2027/);
    expect(screen.queryByRole('button', { name: /Voltar e escolher/ })).not.toBeInTheDocument();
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
    expect(await screen.findByRole('button', { name: 'Gerar Pix à vista' })).toBeInTheDocument();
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
    expect(await screen.findByRole('radio', { name: /Cartão de crédito/ })).toBeInTheDocument();
  });
});
