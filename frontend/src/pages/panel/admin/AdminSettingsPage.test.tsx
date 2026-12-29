import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { it, expect, vi } from 'vitest';
import AdminSettingsPage from './AdminSettingsPage';

const services = vi.hoisted(() => ({ whatsapp: vi.fn(), google: vi.fn() }));
vi.mock('../../../features/panel/gestao', () => ({ gestaoV2: true }));
vi.mock('../../../features/whatsapp/whatsappService', () => ({ fetchStatus: services.whatsapp }));
vi.mock('../../../features/whatsapp/meetingsService', () => ({ fetchGoogleStatus: services.google }));

it('distingue instância desconectada, falha de consulta e nova tentativa independente', async () => {
  services.whatsapp.mockResolvedValue({ configured: true, instance: { status: 'disconnected' } });
  services.google.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ configured: true, connected: true });
  render(<MemoryRouter><AdminSettingsPage /></MemoryRouter>);
  expect(screen.getAllByText('Consultando…')).toHaveLength(2);
  expect(await screen.findByText('Configurado, sem conexão')).toBeInTheDocument();
  expect(await screen.findByText('Consulta indisponível')).toBeInTheDocument();
  expect(screen.queryByText('Conectado')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Tentar novamente.*Google Agenda/ }));
  expect(await screen.findByText('Conectado')).toBeInTheDocument();
  expect(services.whatsapp).toHaveBeenCalledTimes(1);
  expect(services.google).toHaveBeenCalledTimes(2);
});
