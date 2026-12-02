import { Controller, type Control, type FieldErrors, type UseFormRegister } from 'react-hook-form';
import type { DailyScheduleFormValues } from '../schemas';

const DAY_BUTTONS = [
  { iso: 1, short: 'S', label: 'Segunda' },
  { iso: 2, short: 'T', label: 'Terça' },
  { iso: 3, short: 'Q', label: 'Quarta' },
  { iso: 4, short: 'Q', label: 'Quinta' },
  { iso: 5, short: 'S', label: 'Sexta' },
  { iso: 6, short: 'S', label: 'Sábado' },
  { iso: 7, short: 'D', label: 'Domingo' },
] as const;

const WORKDAYS = [1, 2, 3, 4, 5];
const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];

interface DailyRepeatFieldsProps {
  control: Control<DailyScheduleFormValues>;
  register: UseFormRegister<DailyScheduleFormValues>;
  errors: FieldErrors<DailyScheduleFormValues>;
  repeatMode: DailyScheduleFormValues['repeatMode'];
  /** Na edição de uma série não existe "não repete": para parar, remove-se. */
  allowNone: boolean;
}

/** Regra de repetição: semanal (dias marcados) ou mensal (dia do mês). */
export function DailyRepeatFields({ control, register, errors, repeatMode, allowNone }: DailyRepeatFieldsProps) {
  return (
    <fieldset className="panel-field daily-repeat">
      <legend>Repetir</legend>
      <select id="daily-repeat" className="panel-select" aria-label="Repetir" {...register('repeatMode')}>
        {allowNone && <option value="none">Não repete</option>}
        <option value="weekly">Toda semana (ou todo dia)</option>
        <option value="monthly">Todo mês</option>
      </select>

      {repeatMode === 'weekly' && (
        <Controller
          control={control}
          name="weekdays"
          render={({ field }) => {
            const selected = new Set(field.value);
            const toggle = (iso: number) => {
              const next = new Set(selected);
              if (next.has(iso)) next.delete(iso);
              else next.add(iso);
              field.onChange([...next].sort((a, b) => a - b));
            };
            return (
              <div className="daily-repeat__days">
                <div role="group" aria-label="Dias da semana" className="daily-repeat__week">
                  {DAY_BUTTONS.map((d) => (
                    <button
                      key={d.iso}
                      type="button"
                      className="daily-repeat__day"
                      aria-pressed={selected.has(d.iso)}
                      aria-label={d.label}
                      title={d.label}
                      onClick={() => toggle(d.iso)}
                    >
                      {d.short}
                    </button>
                  ))}
                </div>
                <div className="daily-repeat__presets">
                  <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" onClick={() => field.onChange(WORKDAYS)}>
                    Dias úteis
                  </button>
                  <button type="button" className="panel-btn panel-btn--ghost panel-btn--sm" onClick={() => field.onChange(ALL_DAYS)}>
                    Todos os dias
                  </button>
                </div>
              </div>
            );
          }}
        />
      )}
      {errors.weekdays && <p className="panel-field__error">{errors.weekdays.message}</p>}

      {repeatMode === 'monthly' && (
        <label className="daily-repeat__inline">
          Todo dia
          <input
            type="number"
            min={1}
            max={31}
            className="panel-input daily-repeat__month-day"
            aria-invalid={Boolean(errors.monthDay)}
            {...register('monthDay', { valueAsNumber: true })}
          />
          <span className="panel-field__hint">29 a 31 caem no último dia dos meses mais curtos.</span>
        </label>
      )}
      {errors.monthDay && <p className="panel-field__error">{errors.monthDay.message}</p>}

      {repeatMode !== 'none' && (
        <label className="daily-repeat__inline">
          Até
          <input type="date" className="panel-input daily-repeat__ends" {...register('endsOn')} />
          <span className="panel-field__hint">Em branco: repete sem data para acabar.</span>
        </label>
      )}
    </fieldset>
  );
}
