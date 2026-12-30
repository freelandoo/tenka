import { describe, expect, it } from 'vitest';
import type { ClientOverview } from './overview';
import { moneyStatus, nextSteps, recurring, trail } from './rules';

const overview = (over: Record<string, unknown> = {}): ClientOverview => ({
  today: '2026-12-29', people: [], projects: [], services: [], dailies: [], reviews: [], conversations: [], leads: [],
  orders: [], movements: [], costs: [], audit: [], followup: null, collection: null,
  client: { id: 'c1', name: 'Ana', cpf_cnpj: '1', created_at: '2026-10-10T12:00:00Z' },
  money: { received_cents: 0, receivable_cents: 0, overdue_cents: 0, overdue_since: null, first_paid_at: null },
  ...over,
} as unknown as ClientOverview);
const money = (over: object) => ({ ...overview().money, ...over });
const texts = (o: ClientOverview) => nextSteps(o).map((step) => step.text);

describe('regras da ficha', () => {
  it('monta a trilha com o fato mais antigo e deixa em branco o que não aconteceu', () => {
    const steps = trail(overview({ leads: [{ created_at: '2026-10-01T12:00:00Z' }],
      orders: [{ paid_at: '2026-11-02T12:00:00Z', charges: [] }] }));
    expect(steps.map((step) => step.at?.slice(0, 10) ?? null)).toEqual(['2026-10-01', '2026-11-02', '2026-11-02', null, null]);
  });

  it('diz se o atraso já foi avisado e leva à cobrança', () => {
    const o = overview({ money: money({ overdue_cents: 5000, receivable_cents: 5000, overdue_since: '2026-12-20' }),
      collection: { dueDate: '2026-12-20', days: -9, totalCents: 5000, sentAt: null, lastSentAt: null } });
    expect(moneyStatus(o).tone).toBe('urgent');
    expect(nextSteps(o)[0]).toMatchObject({ detail: 'Desde 20/12/2026 · Ainda não avisado',
      go: { to: '/painel/atendimento?aba=cobrancas&cobrar=c1' } });
    expect(nextSteps({ ...o, collection: { ...o.collection!, sentAt: '2026-12-27T15:00:00Z' } })[0]!.detail).toContain('Avisado em 27/12/2026');
    expect(nextSteps({ ...o, collection: { ...o.collection!, lastSentAt: '2026-12-21T15:00:00Z' } })[0]!.detail).toContain('Último aviso em 21/12/2026');
  });

  it('só a última versão de cada entrega pede ação', () => {
    const review = { project_id: 'p1', project_name: 'Site', created_at: '2026-12-20T12:00:00Z', feedback: '' };
    expect(texts(overview({ reviews: [{ ...review, version: 2, decision: 'approved' }, { ...review, version: 1, decision: 'changes' }] }))).toEqual([]);
    expect(texts(overview({ reviews: [{ ...review, version: 2, decision: null }] }))).toEqual(['Site aguarda aprovação']);
  });

  it('projeto finalizado ou arquivado não cobra prazo', () => {
    const project = { id: 'p', name: 'Site', due_date: '2026-12-01', status: 'em_andamento', finalized_at: null, archived_at: null };
    expect(texts(overview({ projects: [project] }))).toEqual(['Site passou do prazo']);
    expect(texts(overview({ projects: [{ ...project, status: 'finalizado' }, { ...project, archived_at: '2026-12-02' }] }))).toEqual([]);
  });

  it('separa assinatura assinada, cancelada e abandonada', () => {
    const charge = { id: 'x', kind: 'subscription', status: 'paid', subscription_status: 'authorized', amount_cents: 1, interval_months: 1, cancel_at: null };
    const states = (over: object) => recurring(overview({ orders: [{ charges: [{ ...charge, ...over }] }] }))[0]!.status;
    expect(states({})).toBe('Assinada');
    expect(states({ subscription_status: 'cancelled' })).toBe('Cancelada');
    expect(states({ status: 'pending', subscription_status: 'pending' })).toBe('Não assinou');
    expect(states({ cancel_at: '2027-01-10T12:00:00Z' })).toBe('Termina em 10/01/2027');
  });
});
