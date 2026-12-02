import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useForm } from 'react-hook-form';
import { describe, expect, it } from 'vitest';
import type { ProfileRow } from '../../../lib/supabase/database.types';
import type { DailyScheduleFormValues } from '../schemas';
import { DailyReminderTargets } from './DailyReminderTargets';

const me = '00000000-0000-4000-8000-000000000001';
const colleague = '00000000-0000-4000-8000-000000000002';
const unverified = '00000000-0000-4000-8000-000000000003';
const profiles = [
  { id: me, name: 'Victor' },
  { id: colleague, name: 'Ana' },
  { id: unverified, name: 'Sem número' },
] as ProfileRow[];

function Form() {
  const { control, register, watch } = useForm<DailyScheduleFormValues>({
    defaultValues: { reminderNotifyAssignee: true, reminderPersonalUserId: '', reminderGroups: [] },
  });
  return <>
    <DailyReminderTargets
      control={control} register={register} assigneeName="Ana" profiles={profiles}
      currentUserId={me} recipients={new Set([me, colleague])} notifyPerson
      selectedPersonalUserId=""
      groups={[{ jid: 'equipe@g.us', subject: 'Equipe', client: null }]} groupsError={null}
    />
    <output data-testid="recipient">{watch('reminderPersonalUserId')}</output>
    <output data-testid="groups">{watch('reminderGroups').join(',')}</output>
  </>;
}

describe('destinos dos avisos', () => {
  it('permite escolher meu WhatsApp e grupo sem oferecer número não verificado', async () => {
    const user = userEvent.setup();
    render(<Form />);
    const personal = screen.getByRole('combobox', { name: 'WhatsApp pessoal de' });
    expect(screen.getByRole('option', { name: 'Responsável: Ana' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Sem número' })).not.toBeInTheDocument();
    await user.selectOptions(personal, me);
    await user.click(screen.getByRole('checkbox', { name: 'Equipe' }));
    expect(screen.getByTestId('recipient')).toHaveTextContent(me);
    expect(screen.getByTestId('groups')).toHaveTextContent('equipe@g.us');
  });
});
