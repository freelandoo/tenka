import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchClients } from '../features/clients/clientsService';
import { PanelActions } from './PanelActions';

const session = vi.hoisted(() => ({ role: 'admin', isAdmin: true }));
vi.mock('../features/auth/AuthContext', () => ({ useAuth: () => session }));
vi.mock('../features/clients/clientsService', () => ({ fetchClients: vi.fn() }));
vi.mock('../features/dailies/components/NewDaily', () => ({ NewDaily: () => null }));
vi.mock('../features/panel/gestao', () => ({ gestaoV2: true }));
vi.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => true }));

function Location() {
  const location = useLocation();
  return <output>{location.pathname}{location.search}</output>;
}

function openSearch() {
  render(<MemoryRouter><PanelActions /><Location /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: /Buscar/ }));
  return screen.getByRole('searchbox');
}

describe('Busca rápida', () => {
  beforeEach(() => {
    vi.mocked(fetchClients).mockReset().mockResolvedValue([]);
    Object.assign(session, { role: 'admin', isAdmin: true });
  });

  it('abre uma seção financeira pelo teclado mesmo se a consulta de clientes falhar', async () => {
    vi.mocked(fetchClients).mockRejectedValueOnce(new Error());
    const input = openSearch();
    expect(screen.queryByText('Projetos · Projetos')).toBeNull();
    fireEvent.change(input, { target: { value: 'pendencias' } });
    expect(await screen.findByText(/Não foi possível carregar os clientes/)).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    expect(screen.getByRole('button', { name: 'Financeiro · Pendências' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(input).toHaveFocus();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(screen.getByText('/painel/admin/financeiro?aba=pending')).toBeInTheDocument();
  });

  it('a equipe não consulta clientes nem recebe atalhos administrativos', () => {
    Object.assign(session, { role: 'staff', isAdmin: false });
    const input = openSearch();
    fireEvent.change(input, { target: { value: 'custos' } });
    expect(fetchClients).not.toHaveBeenCalled();
    expect(screen.queryByText(/Financeiro/)).toBeNull();
    expect(screen.getByText(/Nada encontrado/)).toBeInTheDocument();
  });
});
