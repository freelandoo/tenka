import { describe, expect, it } from 'vitest';
import { reminderDefinitionSchema } from './contracts';

const valid = {
  name: 'Resumo da manhã', cadence: 'daily', weekdays: [1, 2, 3, 4, 5],
  localTime: '08:00', timeZone: 'America/Sao_Paulo', sectionKeys: ['agenda', 'receivables'],
  targetConversationId: null, enabled: false,
};

describe('configuração dos lembretes', () => {
  it('aceita rascunho diário sem grupo e bloqueia ativação sem destino', () => {
    expect(reminderDefinitionSchema.safeParse(valid).success).toBe(true);
    expect(reminderDefinitionSchema.safeParse({ ...valid, enabled: true }).success).toBe(false);
  });

  it('recusa horário, fuso, dia e seção inválidos', () => {
    expect(reminderDefinitionSchema.safeParse({ ...valid, localTime: '25:00' }).success).toBe(false);
    expect(reminderDefinitionSchema.safeParse({ ...valid, timeZone: 'Brasil' }).success).toBe(false);
    expect(reminderDefinitionSchema.safeParse({ ...valid, weekdays: [1, 1] }).success).toBe(false);
    expect(reminderDefinitionSchema.safeParse({ ...valid, sectionKeys: ['inventado'] }).success).toBe(false);
    expect(reminderDefinitionSchema.safeParse({ ...valid, cadence: 'weekly' }).success).toBe(false);
  });
});
