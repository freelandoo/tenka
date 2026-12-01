import { describe, expect, it, vi } from 'vitest';

vi.mock('../env', async () => {
  const actual = await vi.importActual<typeof import('../env')>('../env');
  return { ...actual, env: { ...actual.env, panelUrl: 'https://painel.test' } };
});

import { renderReminderPreview } from './preview';

const snapshot = (toSend: number | null, chase: number | null) => ({
  date: '2026-12-01', timeZone: 'America/Sao_Paulo', asOf: '2026-12-01T11:00:00Z',
  indicators: [
    { key: 'billing_links_to_send', label: 'x', unit: 'count', source: 'finance', value: toSend, asOf: '' },
    { key: 'billing_links_chase', label: 'x', unit: 'count', source: 'finance', value: chase, asOf: '' },
  ],
}) as never;

describe('lembrete: links de cobrança', () => {
  it('mostra só contagens e o link da aba, sem nomes', () => {
    const text = renderReminderPreview(snapshot(3, 1));
    expect(text).toContain('🔗 Links de cobrança\n• 3 para enviar ao cliente\n• 1 vencido(s) sem pagamento: cobrar de novo');
    expect(text).toContain('Lista: https://painel.test/painel/admin/financeiro?aba=links');
  });

  it('sem pendência diz que não há links para enviar', () => {
    expect(renderReminderPreview(snapshot(0, 0))).toContain('• Nenhum link para enviar hoje.');
  });
});
