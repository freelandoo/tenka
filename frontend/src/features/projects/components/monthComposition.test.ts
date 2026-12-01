import { describe, expect, it } from 'vitest';
import type { SubscriptionPaymentRow } from '../../../lib/supabase/database.types';
import { monthComposition, monthStatus, monthTotal } from './monthComposition';

const payment = (over: Partial<SubscriptionPaymentRow>) => ({ id: 'x', project_id: 'p', competence: '2026-11-01',
  amount_cents: 0, status: 'legacy_paid', client_service_id: null, ...over }) as SubscriptionPaymentRow;

describe('composição do mês na lista de Mensalidades', () => {
  it('mostra mensalidade paga mesmo inativa, ao lado do serviço anual, e soma o lançado', () => {
    const items = monthComposition({ competence: '2026-11', monthlyFeeCents: 6000, monthlyActive: false, monthlyName: 'Mensalidade',
      services: [{ id: 'dom', project_id: 'p', name: 'Domínio', amount_cents: 8000, frequency: 'annual', first_due_date: '2026-11-18' }],
      payments: [payment({ id: 'm', amount_cents: 6000, item_name: 'Hospedagem' }),
        payment({ id: 's', amount_cents: 8000, client_service_id: 'dom', item_name: 'Domínio', item_frequency: 'annual' })] });
    expect(items.map((i) => [i.name, i.frequency, i.amountCents])).toEqual([['Hospedagem', null, 6000], ['Domínio', 'annual', 8000]]);
    expect(monthTotal(items)).toBe(14000);
  });

  it('sem nada lançado usa o previsto e ignora cobrança cancelada', () => {
    const items = monthComposition({ competence: '2026-11', monthlyFeeCents: 10000, monthlyActive: true, monthlyName: 'Mensalidade', services: [],
      payments: [payment({ amount_cents: 6000, status: 'cancelled' })] });
    expect(items).toMatchObject([{ name: 'Mensalidade', amountCents: 10000, payment: null }]);
  });
});

describe('status único da linha com várias cobranças', () => {
  it('resume em vez de listar cada cobrança', () => {
    expect(monthStatus([payment({}), payment({ id: 'b' })])).toEqual({ status: 'legacy_paid', label: 'Pago manual' });
    expect(monthStatus([payment({}), payment({ id: 'b', status: 'pending' })]).label).toBe('1 de 2 pagas');
    expect(monthStatus([payment({ status: 'overdue' }), payment({ id: 'b', status: 'pending' })]).label).toBe('Em atraso');
  });
});

describe('itens que não vencem no mês', () => {
  it('domínio anual aparece em outro mês sem somar, com o próximo vencimento; pausado não soma', () => {
    const domain = { id: 'dom', project_id: 'p', name: 'Domínio', amount_cents: 8000, frequency: 'annual' as const, first_due_date: '2026-11-18' };
    const items = monthComposition({ competence: '2027-03', monthlyFeeCents: 10000, monthlyActive: true, monthlyName: 'Mensalidade',
      services: [domain, { ...domain, id: 'gmn', name: 'GMN', frequency: 'monthly' as const, amount_cents: 4000, status: 'paused' as const }],
      payments: [] });
    expect(items.map((i) => [i.name, i.dueThisMonth, i.nextDue, i.active])).toEqual([
      ['Mensalidade', true, null, true], ['Domínio', false, '2027-11', true], ['GMN', false, '2027-04', false]]);
    expect(monthTotal(items)).toBe(10000);
  });
});
