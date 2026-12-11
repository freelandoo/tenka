import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ProfileRow } from '../../../lib/supabase/database.types';
import { DailyFormModal } from './DailyFormModal';

const save = vi.hoisted(() => vi.fn(async () => 'preview'));
vi.mock('../services/dailiesService', () => ({
  fetchReminderGroups: async () => [],
  fetchReminderRecipients: async () => new Set([
    '00000000-0000-4000-8000-000000000001',
    '00000000-0000-4000-8000-000000000002',
  ]),
  createDailyTask: save,
}));
vi.mock('../../panel/PanelOverlay', () => ({
  PanelOverlay: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock('../../panel/ToastContext', () => ({ useToast: () => ({ toast: vi.fn() }) }));

describe('criação do post-it em etapas', () => {
  it('só libera avisos com horário e preserva o destinatário ao avançar', async () => {
    const user = userEvent.setup();
    const me = '00000000-0000-4000-8000-000000000001';
    const ana = '00000000-0000-4000-8000-000000000002';
    const profiles = [{ id: me, name: 'Victor' }, { id: ana, name: 'Ana' }] as ProfileRow[];
    render(<DailyFormModal task={null} day="2026-12-03" rowKey="planejamento"
      projects={[]} profiles={profiles} currentUserId={me} onClose={() => {}} onSaved={() => {}} />);

    await user.type(screen.getByRole('textbox', { name: 'O que será feito? *' }), 'Reunião semanal');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Responsável *' }), 'equipe');
    await user.click(screen.getByRole('button', { name: 'Próximo' }));
    expect(screen.getByText('Defina um horário acima para ativar os avisos.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Avisos no WhatsApp' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Horário (opcional)'), { target: { value: '10:00' } });
    await user.selectOptions(screen.getByRole('combobox', { name: 'Avisos no WhatsApp' }), 'important');
    await user.click(await screen.findByRole('checkbox', { name: 'Avisar uma pessoa no WhatsApp' }));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'WhatsApp pessoal de' }), ana);
    await user.click(screen.getByRole('button', { name: 'Próximo' }));
    expect(screen.getByRole('heading', { name: 'Repetição' })).toBeInTheDocument();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Repetir' }), 'weekly');
    await user.click(screen.getByRole('button', { name: 'Próximo' }));
    await user.click(screen.getByRole('button', { name: 'Criar repetição' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Reunião semanal', startTime: '10:00', reminderOffsets: [60, 10],
      assigneeId: null, assignedToTeam: true,
      reminderPersonalUserId: ana, repeat: { frequency: 'weekly', weekdays: [4], endsOn: null },
    })));
  });
});
