import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { fetchClientLinkCandidates } from '../financeService';
import { NewClientLink } from './NewClientLink';

vi.mock('../financeService', () => ({
  fetchClientLinkCandidates: vi.fn().mockResolvedValue({ cardFeeBps: 498, items: [
    { key: 'pp:1', projectId: 'p', projectName: 'Site', kind: 'stage', description: 'Parcela 2',
      amountCents: 150000, dueDate: '2026-12-05', toCreate: false },
    { key: 'sp:2', projectId: 'p', projectName: 'Site', kind: 'monthly', description: 'Mensalidade dez',
      amountCents: 30000, dueDate: '2026-12-20', toCreate: false, inOpenLink: '2026-12-01' },
    { key: 'pp:3', projectId: 'p', projectName: 'Site', kind: 'stage', description: 'Parcela 4/6',
      amountCents: 5666, dueDate: '2027-03-10', toCreate: false, planInstallments: 6 },
  ], excluded: [{ projectName: 'Site', description: 'Etapa 3', amountCents: 9000, dueDate: '2026-12-10',
    reason: 'Já está em outro link aberto (revogue em Financeiro para reagrupar)' }],
    paid: [{ key: 'pp:9', projectId: 'p', projectName: 'Site', description: 'Entrada', amountCents: 6000, paidOn: '2026-11-23' }] }),
  createClientLink: vi.fn(),
}));
vi.mock('../../clients/clientsService', () => ({ fetchClients: vi.fn().mockResolvedValue([]) }));
const toast = vi.fn();
vi.mock('../../panel/ToastContext', () => ({ useToast: () => ({ toast }) }));

describe('montar cobrança com cliente fixo (Cobranças)', () => {
  it('permite tentar de novo após falha na lista de cobranças', async () => {
    vi.mocked(fetchClientLinkCandidates).mockRejectedValueOnce(new Error());
    render(<NewClientLink fixedClient={{ id: 'c1', name: 'Indemetal' }} onCreated={vi.fn()} onCancel={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Tentar novamente' }));
    expect(await screen.findByRole('checkbox', { name: /Parcela 2/ })).not.toBeChecked();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('preserva a escolha se cancelar o descarte pelo botão de fechar', async () => {
    const onCancel = vi.fn();
    render(<NewClientLink fixedClient={{ id: 'c1', name: 'Indemetal' }} onCreated={vi.fn()} onCancel={onCancel} />);
    const checkbox = await screen.findByRole('checkbox', { name: /Parcela 2/ });
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole('button', { name: 'Fechar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Continuar editando' }));
    expect(checkbox).toBeChecked();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('sem escolher cliente; marca só o que vence até a data', async () => {
    render(<NewClientLink fixedClient={{ id: 'c1', name: 'Indemetal' }} preselectUntil="2026-12-08"
      onCreated={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Montar cobrança · Indemetal' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /Cliente/ })).not.toBeInTheDocument();
    const parcela = await screen.findByRole('checkbox', { name: /Parcela 2/ });
    expect(parcela).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Mensalidade dez/ })).not.toBeChecked();
    expect(screen.getByText(/1 item ·/)).toBeInTheDocument();
    expect(screen.getByText(/está no link de 01\/12\/2026, que será substituído/)).toBeInTheDocument();
    expect(screen.getByText(/Pix parcelado em 6x, escolhido pelo cliente/)).toBeInTheDocument();
    expect(screen.getByText(/Não entram aqui/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Site · Entrada/ })).not.toBeChecked();
    expect(screen.getByText(/Pago em 23\/11\/2026/)).toBeInTheDocument();
    expect(screen.getByText(/Etapa 3/).closest('li')).toHaveTextContent(/outro link aberto/);
    // Prévia do cliente: Pix à vista R$ 1.500,00; cartão com 4,98% na etapa = R$ 1.578,62.
    expect(screen.getByText(/Pix à vista/)).toHaveTextContent(/1\.500,00/);
    expect(screen.getByText(/Cartão até 6x/)).toHaveTextContent(/1\.578,62/);
  });
});
