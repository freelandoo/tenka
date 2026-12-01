import { describe, expect, it, vi } from 'vitest';

vi.mock('../env', async () => {
  const actual = await vi.importActual<typeof import('../env')>('../env');
  return { ...actual, env: { ...actual.env, panelUrl: 'https://painel.test' } };
});

import { renderReminderPreview } from './preview';

const indicator = (key: string, label: string, value: number | null, unit = 'count') =>
  ({ key, label, unit, source: 'finance', value, asOf: '' });
const snapshot = (values: Record<string, number | null>, cadence: 'daily' | 'weekly' = 'daily') => ({
  date: '2026-12-01', timeZone: 'America/Sao_Paulo', asOf: '2026-12-01T11:00:00Z', cadence,
  indicators: Object.entries(values).map(([key, value]) => indicator(key, key, value)),
}) as never;

describe('lembrete: cobranças de clientes', () => {
  it('mostra só as faixas com clientes e o link da aba, sem nomes', () => {
    const text = renderReminderPreview(snapshot({ collections_late_30: 2, collections_late_8_30: 0,
      collections_late_1_7: 1, collections_today: 0, collections_week: 3, collections_to_notify: 4 }));
    expect(text).toContain('📨 Cobranças (clientes)\n• collections_late_30: 2\n• collections_late_1_7: 1\n'
      + '• collections_week: 3\n• collections_to_notify: 4');
    expect(text).toContain('Lista: https://painel.test/painel/atendimento?aba=cobrancas');
  });

  it('sem pendência diz que não há cobrança', () => {
    expect(renderReminderPreview(snapshot({ collections_late_30: 0, collections_late_8_30: 0,
      collections_late_1_7: 0, collections_today: 0, collections_week: 0, collections_to_notify: 0 })))
      .toContain('• Nenhuma cobrança pendente.');
  });

  it('a receber separa projetos de mensalidades e a recorrência tem bloco próprio', () => {
    const text = renderReminderPreview({ date: '2026-12-01', timeZone: 'America/Sao_Paulo', asOf: '', indicators: [
      indicator('due_today_project_cents', 'Hoje · projetos', 50000, 'cents'),
      indicator('recurring_mrr_cents', 'Recorrência mensal', 120000, 'cents'),
    ] } as never);
    expect(text).toMatch(/💰 A receber\n• Hoje · projetos: R\$\s500,00/);
    expect(text).toMatch(/🔁 Recorrência atual\n• Recorrência mensal: R\$\s1\.200,00/);
  });

  it('diárias mostram por pessoa (equipe) depois dos números', () => {
    const text = renderReminderPreview({ date: '2026-12-01', timeZone: 'America/Sao_Paulo', asOf: '',
      indicators: [indicator('tasks_today', 'Para hoje', 3)],
      details: { agenda: ['Por pessoa (hoje / atrasadas): Ana 2/1 · Bruno 1/0'] } } as never);
    expect(text).toContain('🗓️ Diárias\n• Para hoje: 3\nPor pessoa (hoje / atrasadas): Ana 2/1 · Bruno 1/0');
  });
});
