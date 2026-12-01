import { describe, expect, it, vi } from 'vitest';

vi.mock('../env', async () => {
  const actual = await vi.importActual<typeof import('../env')>('../env');
  return { ...actual, env: { ...actual.env, panelUrl: 'https://painel.test' } };
});

import { renderReminderPreview } from './preview';

const indicator = (key: string, value: number | null, unit = 'count') =>
  ({ key, label: key, unit, source: 'finance', value, asOf: '' });
const COLLECTIONS = { collections_late_30: 1, collections_late_8_30: 0, collections_late_1_7: 1,
  collections_today: 0, collections_week: 1, collections_to_notify: 3 };

describe('resumo diário curto', () => {
  it('cabe em ~6 linhas: cobranças, tarefas por pessoa e vencido, sem nome de cliente', () => {
    const text = renderReminderPreview({
      date: '2026-12-02', timeZone: 'America/Sao_Paulo', asOf: '',
      indicators: [
        ...Object.entries(COLLECTIONS).map(([key, value]) => indicator(key, value)),
        indicator('tasks_done_yesterday', 0), indicator('tasks_today', 2), indicator('tasks_overdue', 3),
        indicator('due_today_cents', 0, 'cents'), indicator('overdue_cents', 184940, 'cents'),
      ],
      details: { agenda: ['Atrasadas: Alex 3', 'Para hoje: João 2'] },
    } as never);
    expect(text.replace(/\u00a0/g, ' ')).toBe([
      '*Tenka · 02/12*',
      '📨 Cobrar hoje: 3 clientes · 2 em atraso (1 há +30 dias)',
      'Lista: https://painel.test/painel/atendimento?aba=cobrancas',
      '🗓️ Tarefas: 2 para hoje · 3 atrasadas',
      'Atrasadas: Alex 3',
      'Para hoje: João 2',
      '💰 Vencido: R$ 1.849,40 · vence hoje: R$ 0,00',
    ].join('\n'));
  });

  it('sem ninguém para avisar, uma linha só e sem link', () => {
    const text = renderReminderPreview({ date: '2026-12-02', timeZone: 'America/Sao_Paulo', asOf: '',
      indicators: Object.keys(COLLECTIONS).map((key) => indicator(key, 0)) } as never);
    expect(text).toBe('*Tenka · 02/12*\n📨 Cobranças: ninguém para avisar hoje');
  });
});
