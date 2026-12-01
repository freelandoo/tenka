import { describe, expect, it, vi } from 'vitest';

vi.mock('../env', async () => {
  const actual = await vi.importActual<typeof import('../env')>('../env');
  return { ...actual, env: { ...actual.env, panelUrl: 'https://painel.test' } };
});

import { renderReminderPreview } from './preview';

const indicator = (key: string, value: number | null) => ({ key, label: 'x', unit: 'count', source: 'finance', value, asOf: '' });
const snapshot = (late: number | null, today: number, tomorrow: number, week: number) => ({
  date: '2026-12-01', timeZone: 'America/Sao_Paulo', asOf: '2026-12-01T11:00:00Z',
  indicators: [indicator('collections_late', late), indicator('collections_today', today),
    indicator('collections_tomorrow', tomorrow), indicator('collections_week', week)],
}) as never;

describe('lembrete: cobranças de clientes', () => {
  it('mostra só contagens por etapa e o link da aba, sem nomes', () => {
    const text = renderReminderPreview(snapshot(2, 1, 0, 3));
    expect(text).toContain('📨 Cobranças de clientes\n• 2 atrasado(s) para cobrar\n• 1 vence(m) hoje\n• 3 vence(m) em até 7 dias');
    expect(text).toContain('Lista: https://painel.test/painel/atendimento?aba=cobrancas');
  });

  it('sem pendência diz que não há cobrança para enviar', () => {
    expect(renderReminderPreview(snapshot(0, 0, 0, 0))).toContain('• Nenhuma cobrança para enviar hoje.');
  });

  it('a receber separa projetos de mensalidades e mostra a recorrência', () => {
    const text = renderReminderPreview({ date: '2026-12-01', timeZone: 'America/Sao_Paulo', asOf: '', indicators: [
      { key: 'due_today_project_cents', label: 'Hoje · projetos', unit: 'cents', source: 'finance', value: 50000, asOf: '' },
      { key: 'recurring_mrr_cents', label: 'Recorrência mensal', unit: 'cents', source: 'finance', value: 120000, asOf: '' },
    ] } as never);
    expect(text).toMatch(/💰 A receber\n• Hoje · projetos: R\$\s500,00/);
    expect(text).toMatch(/🔁 Recorrência atual\n• Recorrência mensal: R\$\s1\.200,00/);
  });
});
