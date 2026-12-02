import { z } from 'zod';
import { POSTIT_COLOR_KEYS } from '../projects/colors';
import type { DailyRepeatRule } from '../../lib/supabase/database.types';

export const dailyTaskFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, 'Escreva o que será feito.')
    .max(120, 'O título pode ter no máximo 120 caracteres.'),
  description: z.string().trim().max(2000, 'Descrição longa demais.'),
  colorKey: z.enum(POSTIT_COLOR_KEYS as [string, ...string[]], {
    message: 'Escolha uma cor da paleta.',
  }),
  /** '' = tarefa avulsa; caso contrário, o id do projeto vinculado. */
  projectId: z.string(),
  /** Obrigatório na tela, ainda que a coluna aceite null (ver migration 0009). */
  assigneeId: z.string().min(1, 'Escolha quem é o responsável.'),
});

export type DailyTaskFormValues = z.infer<typeof dailyTaskFormSchema>;

/** Horário, repetição e alcance da edição — ficam fora do schema básico do post-it. */
export const dailyScheduleFormSchema = dailyTaskFormSchema
  .extend({
    startTime: z.string().regex(/^$|^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido.'),
    repeatMode: z.enum(['none', 'weekly', 'monthly']),
    weekdays: z.array(z.number().int().min(1).max(7)),
    monthDay: z.number({ message: 'Dia entre 1 e 31.' }).int().min(1, 'Dia entre 1 e 31.').max(31, 'Dia entre 1 e 31.'),
    endsOn: z.string(),
    /** Só vale para post-it repetido: "só esta" ou "esta e as próximas". */
    scope: z.enum(['one', 'series']),
  })
  .refine((v) => v.repeatMode !== 'weekly' || v.weekdays.length > 0, {
    path: ['weekdays'],
    message: 'Escolha pelo menos um dia.',
  });

export type DailyScheduleFormValues = z.infer<typeof dailyScheduleFormSchema>;

export function toRepeatRule(values: DailyScheduleFormValues): DailyRepeatRule | null {
  const endsOn = values.endsOn === '' ? null : values.endsOn;
  if (values.repeatMode === 'weekly') return { frequency: 'weekly', weekdays: values.weekdays, endsOn };
  if (values.repeatMode === 'monthly') return { frequency: 'monthly', monthDay: values.monthDay, endsOn };
  return null;
}
