import { describe, expect, it } from 'vitest';
import { suggest } from './ReconcileDialog';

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
