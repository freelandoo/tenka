import { describe, expect, it } from 'vitest';
import { renderReminderPreview } from './preview';

const indicator = (key: string, value: number | null, unit = 'count') =>
  ({ key, label: key, unit, source: 'finance', value, asOf: '' });
const COLLECTIONS = { collections_late_30: 1, collections_late_8_30: 0, collections_late_1_7: 1,
  collections_today: 0, collections_week: 1, collections_to_notify: 2 };

describe('resumo diário curto', () => {
  it('poucas linhas, sem link e sem nome de cliente: cobrança urgente, tarefas por pessoa, projetos e valores', () => {
    const text = renderReminderPreview({
      date: '2026-12-02', timeZone: 'America/Sao_Paulo', asOf: '',
      indicators: [
        ...Object.entries(COLLECTIONS).map(([key, value]) => indicator(key, value)),
        indicator('tasks_done_yesterday', 0), indicator('tasks_today', 3), indicator('tasks_overdue', 3),
        indicator('projects_in_progress', 4), indicator('projects_starting', 0), indicator('projects_finalized_yesterday', 0),
        indicator('projects_finalized_month', 0), indicator('projects_late', 4),
        indicator('due_today_cents', 0, 'cents'), indicator('overdue_cents', 184940, 'cents'),
        indicator('recurring_mrr_cents', 155637, 'cents'), indicator('recurring_clients', 10),
      ],
      details: { agenda: ['• Alex — 3 atrasadas', '• João — 3 hoje'] },
    } as never);
    expect(text).toBe([
      '*Tenka · Resumo diário · 02/12*',
      '📨 *Cobrar hoje* — 2 clientes\nNa carteira, 1 cliente com mais de 30 dias de atraso.',
      '📁 *Projetos* — 4 em andamento · 4 com prazo vencido',
      '🗓️ *Tarefas* — 3 para hoje · 3 atrasadas\n• Alex — 3 atrasadas\n• João — 3 hoje',
      '💰 *A receber* — R$ 1.849 em atraso',
      '🔁 *Recorrência* — R$ 1.556/mês (10 clientes)',
    ].join('\n\n'));
    expect(text).not.toMatch(/https?:/);
  });

  it('sem cobrança urgente, uma linha só', () => {
    const text = renderReminderPreview({ date: '2026-12-02', timeZone: 'America/Sao_Paulo', asOf: '',
      indicators: Object.keys(COLLECTIONS).map((key) => indicator(key, 0)) } as never);
    expect(text).toBe('*Tenka · Resumo diário · 02/12*\n\n📨 *Cobrança* — nada urgente hoje');
  });
});
