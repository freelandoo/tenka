import { useState } from 'react';
import { Controller, type Control, type UseFormRegister } from 'react-hook-form';
import { X } from 'lucide-react';
import type { DailyScheduleFormValues } from '../schemas';

const MAX_OFFSETS = 4;

function label(minutes: number): string {
  if (minutes >= 1440) return '1 dia antes';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min antes`;
  return m ? `${h} h ${m} min antes` : `${h} h antes`;
}

interface DailyReminderFieldsProps {
  control: Control<DailyScheduleFormValues>;
  register: UseFormRegister<DailyScheduleFormValues>;
  reminderMode: DailyScheduleFormValues['reminderMode'];
  hasTime: boolean;
  /** Pessoa escolhida para o aviso pessoal. */
  personalName: string | null;
  /** null enquanto carrega; depois, se o responsável tem número verificado. */
  assigneeReachable: boolean | null;
  /** Aviso pessoal marcado em "Enviar para". */
  notifyAssignee: boolean;
}

/** Antecedência dos avisos, vinculada ao horário do post-it. */
export function DailyReminderFields({
  control,
  register,
  reminderMode,
  hasTime,
  personalName,
  assigneeReachable,
  notifyAssignee,
}: DailyReminderFieldsProps) {
  const warn = hasTime && notifyAssignee && assigneeReachable === false;
  const [amount, setAmount] = useState(30);
  const [unit, setUnit] = useState<1 | 60>(1);

  return (
    <fieldset className="panel-field daily-repeat">
      <legend>Avisos no WhatsApp</legend>
      {hasTime ? (
        <>
          <select className="panel-select" aria-label="Avisos no WhatsApp" {...register('reminderMode')}>
            <option value="none">Sem aviso</option>
            <option value="important">Importante: 1 h e 10 min antes</option>
            <option value="custom">Personalizado</option>
          </select>
          <p className="panel-field__hint">O aviso sai antes do horário definido acima.</p>
        </>
      ) : <p className="panel-field__hint">Defina um horário acima para ativar os avisos.</p>}

      {reminderMode === 'custom' && (
        <Controller
          control={control}
          name="reminderOffsets"
          render={({ field }) => {
            const offsets: number[] = field.value;
            const minutes = Math.min(1440, Math.max(1, Math.round(amount * unit)));
            const add = () => {
              if (offsets.includes(minutes) || offsets.length >= MAX_OFFSETS) return;
              field.onChange([...offsets, minutes].sort((a, b) => b - a));
            };
            return (
              <div className="daily-reminders">
                {offsets.length > 0 && (
                  <ul className="daily-reminders__list" aria-label="Avisos configurados">
                    {offsets.map((offset) => (
                      <li key={offset} className="daily-reminders__chip">
                        {label(offset)}
                        <button
                          type="button"
                          aria-label={`Remover aviso ${label(offset)}`}
                          onClick={() => field.onChange(offsets.filter((o) => o !== offset))}
                        >
                          <X size={12} aria-hidden="true" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {offsets.length < MAX_OFFSETS && (
                  <div className="daily-repeat__inline">
                    <input
                      type="number"
                      min={1}
                      max={unit === 1 ? 1440 : 24}
                      className="panel-input daily-repeat__month-day"
                      aria-label="Quanto tempo antes"
                      value={amount}
                      onChange={(e) => setAmount(Number(e.target.value))}
                    />
                    <select
                      className="panel-select daily-reminders__unit"
                      aria-label="Unidade"
                      value={unit}
                      onChange={(e) => setUnit(Number(e.target.value) as 1 | 60)}
                    >
                      <option value={1}>min antes</option>
                      <option value={60}>h antes</option>
                    </select>
                    <button type="button" className="panel-btn panel-btn--sm" onClick={add}>
                      Adicionar
                    </button>
                  </div>
                )}
              </div>
            );
          }}
        />
      )}

      {hasTime && reminderMode !== 'none' && (
        <p className={`panel-field__hint${warn ? ' daily-reminders__warn' : ''}`}>
          {warn
              ? `${personalName ?? 'A pessoa escolhida'} ainda não verificou um WhatsApp em Meu perfil: o aviso pessoal não vai sair.`
              : 'Os avisos param quando a tarefa for marcada como feita.'}
        </p>
      )}
    </fieldset>
  );
}
