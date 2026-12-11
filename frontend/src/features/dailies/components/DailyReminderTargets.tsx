import { useMemo, useState } from 'react';
import { Controller, type Control, type UseFormRegister } from 'react-hook-form';
import type { ReminderGroup } from '../services/dailiesService';
import type { ProfileRow } from '../../../lib/supabase/database.types';
import type { DailyScheduleFormValues } from '../schemas';

interface DailyReminderTargetsProps {
  control: Control<DailyScheduleFormValues>;
  register: UseFormRegister<DailyScheduleFormValues>;
  assigneeName: string | null;
  profiles: ProfileRow[];
  currentUserId: string | null;
  recipients: Set<string> | null;
  selectedPersonalUserId: string;
  notifyPerson: boolean;
  /** null enquanto carrega. */
  groups: ReminderGroup[] | null;
  groupsError: string | null;
}

/** Para onde vão os avisos: pessoa da equipe e/ou grupos. */
export function DailyReminderTargets({
  control,
  register,
  assigneeName,
  profiles,
  currentUserId,
  recipients,
  selectedPersonalUserId,
  notifyPerson,
  groups,
  groupsError,
}: DailyReminderTargetsProps) {
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('pt-BR');
    if (!groups || !q) return groups ?? [];
    return groups.filter((g) =>
      `${g.subject} ${g.client ?? ''}`.toLocaleLowerCase('pt-BR').includes(q));
  }, [groups, query]);

  return (
    <fieldset className="panel-field daily-repeat">
      <legend>Enviar para</legend>
      <div className="daily-personal">
        <label className="panel-checkbox">
          <input type="checkbox" {...register('reminderNotifyAssignee')} />
          Avisar uma pessoa no WhatsApp
        </label>
        {notifyPerson && (
          <>
            <select className="panel-select" aria-label="WhatsApp pessoal de" {...register('reminderPersonalUserId')}>
              <option value="">{assigneeName ? `Responsável: ${assigneeName}` : 'Selecione uma pessoa…'}</option>
              {selectedPersonalUserId && recipients && !recipients.has(selectedPersonalUserId) && (
                <option value={selectedPersonalUserId}>Número sem verificação — escolha outro</option>
              )}
              {profiles.filter((profile) => recipients?.has(profile.id)).map((profile) => (
                <option key={profile.id} value={profile.id}>
                  {profile.id === currentUserId ? `Meu WhatsApp (${profile.name})` : profile.name}
                </option>
              ))}
            </select>
            <p className="panel-field__hint">Outras pessoas aparecem após verificar o número em Meu perfil.</p>
          </>
        )}
      </div>

      <Controller
        control={control}
        name="reminderGroups"
        render={({ field }) => {
          const selected = new Set<string>(field.value);
          const toggle = (jid: string) => {
            const next = new Set(selected);
            if (next.has(jid)) next.delete(jid);
            else next.add(jid);
            field.onChange([...next]);
          };
          return (
            <div className="daily-groups">
              <div className="daily-groups__bar">
                <span className="daily-groups__count">
                  {selected.size === 0 ? 'Nenhum grupo' : `${selected.size} grupo${selected.size > 1 ? 's' : ''}`}
                </span>
                {groups && groups.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="panel-btn panel-btn--ghost panel-btn--sm"
                      onClick={() => field.onChange(groups.map((g) => g.jid))}
                    >
                      Todos os grupos
                    </button>
                    {selected.size > 0 && (
                      <button
                        type="button"
                        className="panel-btn panel-btn--ghost panel-btn--sm"
                        onClick={() => field.onChange([])}
                      >
                        Limpar
                      </button>
                    )}
                  </>
                )}
              </div>

              {groupsError && <p className="panel-field__hint daily-reminders__warn">{groupsError}</p>}
              {!groups && !groupsError && <p className="panel-field__hint">Carregando grupos do WhatsApp…</p>}
              {groups && groups.length > 6 && (
                <input
                  type="search"
                  className="panel-input"
                  placeholder="Buscar grupo ou cliente"
                  aria-label="Buscar grupo ou cliente"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              {groups && (
                <ul className="daily-groups__list" aria-label="Grupos do WhatsApp">
                  {filtered.map((g) => (
                    <li key={g.jid}>
                      <label className="panel-checkbox daily-groups__item">
                        <input type="checkbox" checked={selected.has(g.jid)} onChange={() => toggle(g.jid)} />
                        <span className="daily-groups__name">{g.subject}</span>
                        {g.client && <span className="daily-groups__client">Cliente: {g.client}</span>}
                      </label>
                    </li>
                  ))}
                  {filtered.length === 0 && <li className="panel-field__hint">Nenhum grupo encontrado.</li>}
                </ul>
              )}
            </div>
          );
        }}
      />
    </fieldset>
  );
}
