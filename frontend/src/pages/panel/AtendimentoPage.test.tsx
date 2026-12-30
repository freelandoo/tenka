import { render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import AtendimentoPage from './AtendimentoPage';

vi.mock('../../features/panel/gestao', () => ({ gestaoV2: true }));
vi.mock('../../features/whatsapp/AtendimentoInbox', () => ({ AtendimentoInbox: () => null }));
vi.mock('../../features/whatsapp/IntegrationBar', () => ({ IntegrationBar: () => null }));
vi.mock('../../features/whatsapp/whatsappService', () => ({
  fetchStatus: () => Promise.resolve({ configured: true, instance: null, internalGroup: null }),
}));
vi.mock('../../features/reminders/RemindersManager', () => ({ RemindersManager: () => null }));
vi.mock('../../features/collections/CollectionsView', () => ({ CollectionsView: () => null }));
vi.mock('../../features/projects/components/FollowupView', () => ({ FollowupView: () => null }));
vi.mock('../../lib/api/events', () => ({ subscribeRealtime: () => () => {} }));

const Where = () => { const { pathname, search } = useLocation(); return <output>{pathname + search}</output>; };

it.each([
  ['?google=erro&detalhe=x', '/painel/admin/configuracoes?google=erro&detalhe=x'],
  ['?aba=lembretes', '/painel/admin/configuracoes/lembretes'],
])('leva %s para Configurações', async (search, target) => {
  render(<MemoryRouter initialEntries={['/painel/atendimento' + search]}><AtendimentoPage /><Where /></MemoryRouter>);
  expect(await screen.findByText(target)).toBeInTheDocument();
});

it('avisa quando o WhatsApp está desconectado e aponta onde conectar', async () => {
  render(<MemoryRouter initialEntries={['/painel/atendimento']}><AtendimentoPage /></MemoryRouter>);
  expect(await screen.findByRole('link', { name: 'Ver conexões' })).toHaveAttribute('href', '/painel/admin/configuracoes');
  expect(screen.queryByRole('tab', { name: 'Lembretes' })).toBeNull();
});
