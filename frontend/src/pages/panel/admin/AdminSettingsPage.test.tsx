import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { it, expect, vi } from 'vitest';
import AdminSettingsPage from './AdminSettingsPage';

const services = vi.hoisted(() => ({ whatsapp: vi.fn(), google: vi.fn() }));
vi.mock('../../../features/panel/gestao', () => ({ gestaoV2: true }));
vi.mock('../../../features/panel/ToastContext', () => {
  const value = { toast: vi.fn() };
  return { useToast: () => value };
});
vi.mock('../../../features/whatsapp/whatsappService', () => ({ fetchStatus: services.whatsapp }));
vi.mock('../../../features/whatsapp/meetingsService', () => ({ fetchGoogleStatus: services.google }));

it('gerencia as conexões aqui e trata a falha de cada uma separadamente', async () => {
  services.whatsapp.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ configured: true, instance: { status: 'disconnected' }, internalGroup: null });
  services.google.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ configured: true, connected: true, email: 'agenda@exemplo.test' });
  render(<MemoryRouter><AdminSettingsPage /></MemoryRouter>);
  fireEvent.click(await screen.findByRole('button', { name: 'Consultar a agenda de novo' }));
  expect(await screen.findByText('Agenda de agenda@exemplo.test')).toBeInTheDocument();
  expect(screen.queryByText('Conectar por QR Code')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Consultar o WhatsApp de novo' }));
  expect(await screen.findByRole('button', { name: 'Conectar por QR Code' })).toBeInTheDocument();
  expect(services.whatsapp).toHaveBeenCalledTimes(2);
});
