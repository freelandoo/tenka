import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { NewClientLink } from './NewClientLink';

vi.mock('../financeService', () => ({
  fetchClientLinkCandidates: vi.fn().mockResolvedValue([
    { key: 'pp:1', projectId: 'p', projectName: 'Site', kind: 'stage', description: 'Parcela 2',
      amountCents: 150000, dueDate: '2026-12-05', toCreate: false },
    { key: 'sp:2', projectId: 'p', projectName: 'Site', kind: 'monthly', description: 'Mensalidade dez',
      amountCents: 30000, dueDate: '2026-12-20', toCreate: false },
  ]),
  createClientLink: vi.fn(),
}));
vi.mock('../../clients/clientsService', () => ({ fetchClients: vi.fn().mockResolvedValue([]) }));
// toast estável, como no app (useCallback); uma função nova por render faria o efeito repetir.
const toast = vi.fn();
vi.mock('../../panel/ToastContext', () => ({ useToast: () => ({ toast }) }));

describe('montar cobrança com cliente fixo (Cobranças)', () => {
  it('sem escolher cliente; marca só o que vence até a data', async () => {
    render(<NewClientLink fixedClient={{ id: 'c1', name: 'Indemetal' }} preselectUntil="2026-12-08"
      onCreated={vi.fn()} onCancel={vi.fn()} />);
    expect(screen.getByRole('heading', { name: 'Montar cobrança · Indemetal' })).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: /Cliente/ })).not.toBeInTheDocument();
    const parcela = await screen.findByRole('checkbox', { name: /Parcela 2/ });
    expect(parcela).toBeChecked();
    expect(screen.getByRole('checkbox', { name: /Mensalidade dez/ })).not.toBeChecked();
    expect(screen.getByText(/1 item\(ns\)/)).toBeInTheDocument();
  });
});
