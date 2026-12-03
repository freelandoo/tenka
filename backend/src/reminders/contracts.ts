import { z } from 'zod';

export const reminderSections = [
  'agenda', 'receivables', 'receipts', 'costs', 'store', 'sales', 'followup', 'billing_links',
  'projects', 'leads', 'recurring', 'weekly_growth', 'projects_list', 'agenda_list',
] as const;
export type ReminderSection = (typeof reminderSections)[number];
export type ReminderCadence = 'daily' | 'weekly';

/** Em que relatório cada seção entra. Espelha reminders/sections (daily/weekly). */
export const sectionCadences: Record<ReminderSection, readonly ReminderCadence[]> = {
  agenda: ['daily', 'weekly'], billing_links: ['daily', 'weekly'], projects: ['daily', 'weekly'],
  sales: ['daily', 'weekly'], leads: ['daily', 'weekly'], recurring: ['daily', 'weekly'],
  followup: ['daily'], receivables: ['daily'], receipts: ['daily'], costs: ['daily'], store: ['daily'],
  weekly_growth: ['weekly'], projects_list: ['daily'], agenda_list: ['daily'],
};

export const sectionsFitCadence = (cadence: ReminderCadence, keys: readonly string[]) =>
  keys.every((key) => sectionCadences[key as ReminderSection]?.includes(cadence));

/** ISO: segunda = 1, domingo = 7. A semana segue o fuso do lembrete. */
export const reminderDefinitionBaseSchema = z.object({
  name: z.string().trim().min(1).max(120),
  cadence: z.enum(['daily', 'weekly']),
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7)
    .refine((days) => new Set(days).size === days.length, 'Dias repetidos.'),
  localTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
  timeZone: z.string().max(100).refine((value) => {
    try { new Intl.DateTimeFormat('pt-BR', { timeZone: value }); return true; }
    catch { return false; }
  }, 'Fuso inválido.'),
  sectionKeys: z.array(z.enum(reminderSections)).min(1)
    .refine((keys) => new Set(keys).size === keys.length, 'Seções repetidas.'),
  targetConversationId: z.string().uuid().nullable(),
  enabled: z.boolean().default(false),
});

export const reminderDefinitionSchema = reminderDefinitionBaseSchema.superRefine((value, ctx) => {
  if (value.cadence === 'weekly' && value.weekdays.length !== 1) {
    ctx.addIssue({ code: 'custom', path: ['weekdays'], message: 'Resumo semanal precisa de um dia.' });
  }
  if (!sectionsFitCadence(value.cadence, value.sectionKeys)) {
    ctx.addIssue({ code: 'custom', path: ['sectionKeys'], message: 'Seções incompatíveis com a frequência.' });
  }
  if (value.enabled && !value.targetConversationId) {
    ctx.addIssue({ code: 'custom', path: ['targetConversationId'], message: 'Escolha um grupo antes de ativar.' });
  }
});

export type ReminderDefinitionInput = z.infer<typeof reminderDefinitionSchema>;

export interface ReminderIndicator {
  key: string;
  label: string;
  /** null = fonte indisponível; 0 = fonte consultada sem ocorrências. */
  value: number | null;
  unit: 'count' | 'cents' | 'percent';
  source: 'dailies' | 'finance' | 'costs' | 'store' | 'projects' | 'whatsapp';
  asOf: string;
}
