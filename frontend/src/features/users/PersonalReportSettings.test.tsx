import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PersonalReportSettings } from './PersonalReportSettings';
import { fetchPersonalReportSettings, savePersonalReportSettings } from './personalReportsService';

vi.mock('../panel/ToastContext', () => ({ useToast: () => ({ toast: vi.fn() }) }));
vi.mock('./personalReportsService', () => ({
  fetchPersonalReportSettings: vi.fn(), savePersonalReportSettings: vi.fn(),
  requestPersonalReportCode: vi.fn(), confirmPersonalReportCode: vi.fn(),
  sendPersonalReportTest: vi.fn(),
}));

const initial = { phone: '+5511999999999', verified: true, enabled: false,
  localTimes: ['08:00'], timeZone: 'America/Sao_Paulo' };

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchPersonalReportSettings).mockResolvedValue(initial);
  vi.mocked(savePersonalReportSettings).mockResolvedValue({ ...initial, enabled: true,
    localTimes: ['08:00', '17:00'] });
});

describe('lembretes pessoais', () => {
  it('permite cadastrar outro horário e ativar o resumo para o número confirmado', async () => {
    render(<PersonalReportSettings />);
    expect(await screen.findByRole('heading', { name: 'Resumo pessoal por WhatsApp' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Adicionar horário/ }));
    expect(screen.getByLabelText('Horário 2')).toHaveValue('17:00');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Receber meu resumo pessoal todos os dias' }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar lembretes' }));
    await waitFor(() => expect(savePersonalReportSettings).toHaveBeenCalledWith({
      phone: '+5511999999999', enabled: true, localTimes: ['08:00', '17:00'],
    }));
  });

  it('mantém o formulário indisponível se não carregar as preferências', async () => {
    vi.mocked(fetchPersonalReportSettings).mockRejectedValueOnce(new Error('offline'));
    render(<PersonalReportSettings />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não foi possível carregar');
    expect(screen.queryByRole('button', { name: 'Salvar lembretes' })).not.toBeInTheDocument();
  });
});
