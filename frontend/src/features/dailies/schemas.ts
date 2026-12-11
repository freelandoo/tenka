import { z } from 'zod';
import { POSTIT_COLOR_KEYS } from '../projects/colors';
import type { DailyRepeatRule } from '../../lib/supabase/database.types';

export const TEAM_ASSIGNEE = 'equipe';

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
    reminderMode: z.enum(['none', 'important', 'custom']),
    /** Minutos antes do horário, já resolvidos a partir do modo. */
    reminderOffsets: z.array(z.number().int().min(1).max(1440)).max(4, 'No máximo 4 avisos.'),
    reminderNotifyAssignee: z.boolean(),
    reminderPersonalUserId: z.string().uuid().or(z.literal('')),
    reminderGroups: z.array(z.string()).max(100, 'No máximo 100 grupos.'),
    /** Só vale para post-it repetido: "só esta" ou "esta e as próximas". */
    scope: z.enum(['one', 'series']),
  })
  .refine((v) => v.repeatMode !== 'weekly' || v.weekdays.length > 0, {
    path: ['weekdays'],
    message: 'Escolha pelo menos um dia.',
  })
  .refine((v) => reminderOffsetsFor(v).length === 0 || !v.reminderNotifyAssignee
    || v.assigneeId !== TEAM_ASSIGNEE || Boolean(v.reminderPersonalUserId), {
    path: ['reminderPersonalUserId'],
    message: 'Escolha uma pessoa para receber o aviso ou desative o WhatsApp pessoal.',
  })
  .refine((v) => reminderOffsetsFor(v).length === 0 || v.startTime !== '', {
    path: ['startTime'],
    message: 'Avisos precisam de um horário.',
  })
  .refine((v) => v.reminderMode !== 'custom' || v.reminderOffsets.length > 0, {
    path: ['reminderOffsets'],
    message: 'Adicione pelo menos um aviso personalizado.',
  })
  .refine((v) => reminderOffsetsFor(v).length === 0 || v.reminderNotifyAssignee || v.reminderGroups.length > 0, {
    path: ['reminderGroups'],
    message: 'Escolha para onde vai o aviso.',
  });

/** "Importante" avisa 1 h e 10 min antes. */
export const IMPORTANT_OFFSETS = [60, 10];

export function reminderOffsetsFor(values: {
  reminderMode: 'none' | 'important' | 'custom';
  reminderOffsets: number[];
}): number[] {
  if (values.reminderMode === 'important') return IMPORTANT_OFFSETS;
  if (values.reminderMode === 'custom') return values.reminderOffsets;
  return [];
}

export function reminderModeOf(offsets: number[]): 'none' | 'important' | 'custom' {
  if (!offsets.length) return 'none';
  const sorted = [...offsets].sort((a, b) => b - a);
  return sorted.join() === IMPORTANT_OFFSETS.join() ? 'important' : 'custom';
}

export type DailyScheduleFormValues = z.infer<typeof dailyScheduleFormSchema>;

export function toRepeatRule(values: DailyScheduleFormValues): DailyRepeatRule | null {
  const endsOn = values.endsOn === '' ? null : values.endsOn;
  if (values.repeatMode === 'weekly') return { frequency: 'weekly', weekdays: values.weekdays, endsOn };
  if (values.repeatMode === 'monthly') return { frequency: 'monthly', monthDay: values.monthDay, endsOn };
  return null;
}
