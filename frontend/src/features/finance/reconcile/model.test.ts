import { describe, expect, it } from 'vitest';
import { buildCandidates, suggest } from './model';
import type { ReconcileContext } from '../financeService';

describe('sugestão de conciliação', () => {
  it('acha a menor combinação que fecha o valor e ignora cobrança emitida', () => {
    const items = [
      { key: 'etapa', amount: 4667 }, { key: 'mensal', amount: 5990 },
      { key: 'emitida', amount: 10657, blocked: 'emitida' }, { key: 'outra', amount: 100 },
    ];
    expect(suggest(items, 10657)).toEqual(['etapa', 'mensal']);
    expect(suggest(items, 999)).toEqual([]);
  });
});

describe('cobranças do cliente na conciliação', () => {
  it('libera etapa cancelada no Asaas e bloqueia a emitida no provedor', () => {
    const context = { paymentDate: '2026-11-18', projects: [], openMonths: [], paidStages: [], paidMonths: [], subscriptions: [], services: [],
      openStages: [
        { id: 'a', project_id: 'p', project_name: 'Site', name: 'Etapa 1', amount_cents: 3000, due_date: '2026-11-09', status: 'cancelled', issued: false },
        { id: 'b', project_id: 'p', project_name: 'Site', name: 'Etapa 2', amount_cents: 27000, due_date: '2026-11-16', status: 'pending', issued: true },
      ] } as ReconcileContext;
    const [cancelled, issued] = buildCandidates(context);
    expect(cancelled).toMatchObject({ kind: 'settled', blocked: undefined });
    expect(cancelled!.detail).toContain('cancelada no Asaas');
    expect(issued!.blocked).toContain('Emitida no provedor');
  });
});
