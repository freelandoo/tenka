import { describe, expect, it } from 'vitest';
import type { CostRow, ProjectRow } from '../../lib/supabase/database.types';
import {
  mesAnterior,
  saudeAtraso,
  saudeConcentracao,
  saudeCobertura,
  saudeMargem,
  saudeRecorrencia,
  costCountsInCompetence,
  summarize,
  summarizeByClient,
} from './financeService';

const project = (over: Partial<ProjectRow> = {}): ProjectRow => ({
  id: crypto.randomUUID(),
  name: 'Projeto',
  description: '',
  value_cents: 0,
  monthly_fee_cents: 0,
  subscription_active: false,
  client_id: null,
  client_name: 'Cliente A',
  client_phone: '',
  client_email: '',
  due_day: null,
  company: 'tenka',
  due_date: '2026-07-10',
  status: 'em_andamento',
  color_key: 'amarelo',
  position: 0,
  finalized_at: null,
  created_by: null,
  created_at: '2026-07-01T00:00:00Z',
  updated_at: '2026-07-01T00:00:00Z',
  archived_at: null,
  ...over,
});

const cost = (over: Partial<CostRow> = {}): CostRow => ({
  id: crypto.randomUUID(),
  project_id: null,
  client_id: null,
  description: 'Custo',
  amount_cents: 0,
  kind: 'mensal',
  incurred_on: '2026-07-01',
  ends_on: null,
  notes: '',
  active: true,
  created_by: null,
  created_at: '2026-07-01T00:00:00Z',
  updated_at: '2026-07-01T00:00:00Z',
  ...over,
});

const base = {
  headcount: 2,
  year: 2026,
  month: 7,
  today: '2026-07-25',
};

describe('summarizeByClient', () => {
  it('agrupa receita recorrente e custos atribuídos por cliente, com margem', () => {
    const rows = summarizeByClient({
      year: 2026, month: 7,
      projects: [
        project({ id: 'p1', client_id: 'c1', client_name: 'Alfa', monthly_fee_cents: 100_000, subscription_active: true }),
        project({ id: 'p2', client_id: 'c1', client_name: 'Alfa', monthly_fee_cents: 50_000, subscription_active: false }),
        project({ id: 'p3', client_id: 'c2', client_name: 'Beta', monthly_fee_cents: 30_000, subscription_active: true }),
      ],
      costs: [
        cost({ project_id: 'p1', client_id: 'c1', kind: 'mensal', amount_cents: 20_000 }),
        cost({ project_id: 'p1', client_id: 'c1', kind: 'unico', amount_cents: 10_000, incurred_on: '2026-07-05' }),
        cost({ project_id: 'p3', client_id: 'c2', kind: 'unico', amount_cents: 90_000, incurred_on: '2026-06-30' }), // outro mês: ignora
        cost({ project_id: null, kind: 'mensal', amount_cents: 500_000 }), // empresa: não entra
      ],
    });

    const alfa = rows.find((r) => r.key === 'c1')!;
    expect(alfa.receitaRecorrenteCents).toBe(100_000); // só a ativa
    expect(alfa.projetosComMensalidade).toBe(2);
    expect(alfa.custoMensalCents).toBe(20_000);
    expect(alfa.custoVariavelCents).toBe(10_000);
    expect(alfa.margemCents).toBe(70_000);

    const beta = rows.find((r) => r.key === 'c2')!;
    expect(beta.custoVariavelCents).toBe(0); // custo de junho não conta em julho
    expect(beta.margemCents).toBe(30_000);

    // Alfa primeiro (maior receita); nenhuma linha de custo de empresa.
    expect(rows.map((r) => r.key)).toEqual(['c1', 'c2']);
  });

  it('inclui serviço mensal na receita recorrente e periódico mensalizado à parte', () => {
    const rows = summarizeByClient({
      year: 2026, month: 7,
      projects: [project({ id: 'p1', client_id: 'c1', client_name: 'Alfa', monthly_fee_cents: 100_000, subscription_active: true })],
      costs: [],
      services: [
        { project_id: 'p1', amount_cents: 50_000, frequency: 'monthly', first_due_date: '2026-07-09' },
        { project_id: 'p1', amount_cents: 120_000, frequency: 'annual', first_due_date: '2026-07-09' },
        { project_id: 'p1', amount_cents: 30_000, frequency: 'once', first_due_date: '2026-08-09' },
        { project_id: 'desconhecido', amount_cents: 999, frequency: 'monthly', first_due_date: '2026-07-09' },
      ],
    });
    const alfa = rows.find((r) => r.key === 'c1')!;
    expect(alfa.receitaRecorrenteCents).toBe(150_000); // 100k mensalidade + 50k serviço mensal
    expect(alfa.receitaPeriodicaMensalCents).toBe(120_000); // anual entra inteiro no mês do vencimento
    expect(alfa.margemCents).toBe(270_000); // recorrente + periódico devido, sem custos
  });

  it('não antecipa serviço agendado e respeita a frequência por competência', () => {
    const service = { project_id: 'p1', amount_cents: 80_000, frequency: 'annual' as const, first_due_date: '2026-09-09' };
    const projects = [project({ id: 'p1', client_id: 'c1', client_name: 'Alfa' })];

    expect(summarizeByClient({ year: 2026, month: 8, projects, costs: [], services: [service] }))
      .toHaveLength(0);
    expect(summarizeByClient({ year: 2026, month: 9, projects, costs: [], services: [service] })[0]
      ?.receitaPeriodicaMensalCents).toBe(80_000);
    expect(summarizeByClient({ year: 2026, month: 10, projects, costs: [], services: [service] }))
      .toHaveLength(0);
  });

  it('omite cliente sem receita recorrente nem custo atribuído', () => {
    const rows = summarizeByClient({
      year: 2026, month: 7,
      projects: [project({ client_id: 'c9', client_name: 'Sem recorrência', value_cents: 900_000 })],
      costs: [],
    });
    expect(rows).toHaveLength(0);
  });
});

describe('competência dos serviços adicionais', () => {
  it('leva o valor integral ao Financeiro somente no mês em que o serviço vence', () => {
    const projects = [project({ id: 'p1', due_date: '2025-01-10' })];
    const services = [{
      project_id: 'p1', amount_cents: 80_000, frequency: 'annual' as const,
      first_due_date: '2026-09-09',
    }];

    const august = summarize({ ...base, month: 8, projects, costs: [], services });
    const september = summarize({ ...base, month: 9, projects, costs: [], services });
    const october = summarize({ ...base, month: 10, projects, costs: [], services });

    expect(august.receitaTotal).toBe(0);
    expect(september.receitaTotal).toBe(80_000);
    expect(october.receitaTotal).toBe(0);
  });
});

describe('competência de custos recorrentes', () => {
  it('respeita frequência e encerramento sem trazer recorrência futura', () => {
    expect(costCountsInCompetence(cost({ kind: 'trimestral', incurred_on: '2026-02-10' }), '2026-02')).toBe(true);
    expect(costCountsInCompetence(cost({ kind: 'trimestral', incurred_on: '2026-02-10' }), '2026-03')).toBe(false);
    expect(costCountsInCompetence(cost({ kind: 'trimestral', incurred_on: '2026-02-10' }), '2026-05')).toBe(true);
    expect(costCountsInCompetence(cost({ kind: 'anual', incurred_on: '2026-02-10', ends_on: '2027-02-01' }), '2027-02')).toBe(false);
  });
});

describe('summarize — receita', () => {
  it('reconhece o valor do projeto no mês da entrega e ignora os outros meses', () => {
    const s = summarize({
      ...base,
      costs: [],
      projects: [
        project({ value_cents: 500_000, due_date: '2026-07-03' }),
        project({ value_cents: 300_000, due_date: '2026-07-28' }),
        project({ value_cents: 900_000, due_date: '2026-08-01' }),
      ],
    });

    expect(s.receitaProjetos).toBe(800_000);
    expect(s.entregas).toBe(2);
  });

  it('soma só as mensalidades ativas no MRR e guarda as desligadas como receita parada', () => {
    const s = summarize({
      ...base,
      costs: [],
      projects: [
        project({ monthly_fee_cents: 100_000, subscription_active: true }),
        project({ monthly_fee_cents: 50_000, subscription_active: true }),
        project({ monthly_fee_cents: 80_000, subscription_active: false }),
      ],
    });

    expect(s.mrr).toBe(150_000);
    expect(s.recorrencia).toEqual({
      contratos: 3,
      ativos: 2,
      pct: (2 / 3) * 100,
      paradaCents: 80_000,
    });
  });

  it('compara com o mês anterior mantendo o MRR nos dois lados', () => {
    const s = summarize({
      ...base,
      costs: [],
      projects: [
        project({ value_cents: 400_000, due_date: '2026-07-10' }),
        project({ value_cents: 250_000, due_date: '2026-06-10' }),
        project({ monthly_fee_cents: 100_000, subscription_active: true }),
      ],
    });

    expect(s.receitaTotal).toBe(500_000);
    expect(s.receitaTotalAnterior).toBe(350_000);
  });

  it('vira o ano ao buscar o mês anterior de janeiro', () => {
    expect(mesAnterior('2026-01')).toBe('2025-12');
    expect(mesAnterior('2026-07')).toBe('2026-06');
  });
});

describe('summarize — custo e margem', () => {
  it('separa competências, inclusive no mesmo mês de anos diferentes', () => {
    const october = summarize({
      ...base,
      year: 2026,
      month: 10,
      projects: [],
      costs: [
        cost({ kind: 'unico', amount_cents: 50_000, incurred_on: '2026-10-12' }),
        cost({ kind: 'unico', amount_cents: 80_000, incurred_on: '2026-11-12' }),
        cost({ kind: 'unico', amount_cents: 90_000, incurred_on: '2025-10-12' }),
        cost({ kind: 'mensal', amount_cents: 10_000, incurred_on: '2026-11-01' }),
      ],
    });
    const november = summarize({
      ...base,
      year: 2026,
      month: 11,
      projects: [],
      costs: [
        cost({ kind: 'unico', amount_cents: 50_000, incurred_on: '2026-10-12' }),
        cost({ kind: 'unico', amount_cents: 80_000, incurred_on: '2026-11-12' }),
        cost({ kind: 'unico', amount_cents: 90_000, incurred_on: '2025-10-12' }),
        cost({ kind: 'mensal', amount_cents: 10_000, incurred_on: '2026-11-01' }),
      ],
    });

    expect(october.custoTotal).toBe(50_000);
    expect(november.custoTotal).toBe(90_000);
  });

  it('não antecipa um custo mensal antes do início da vigência', () => {
    const beforeStart = summarize({
      ...base,
      year: 2026,
      month: 10,
      projects: [],
      costs: [cost({ kind: 'mensal', amount_cents: 70_000, incurred_on: '2026-11-01' })],
    });

    expect(beforeStart.custoFixo).toBe(0);
  });

  it('separa custo fixo (mensal) do único do mês e ignora o inativo', () => {
    const s = summarize({
      ...base,
      projects: [project({ value_cents: 1_000_000 })],
      costs: [
        cost({ kind: 'mensal', amount_cents: 200_000 }),
        cost({ kind: 'mensal', amount_cents: 90_000, active: false }),
        cost({ kind: 'unico', amount_cents: 60_000, incurred_on: '2026-07-14' }),
        cost({ kind: 'unico', amount_cents: 300_000, incurred_on: '2026-05-14' }),
      ],
    });

    expect(s.custoFixo).toBe(200_000);
    expect(s.custoVariavel).toBe(60_000);
    expect(s.custoTotal).toBe(260_000);
    expect(s.resultado).toBe(740_000);
    expect(s.margemPct).toBeCloseTo(74);
  });

  it('devolve null em vez de zero quando não há receita para dividir', () => {
    const s = summarize({ ...base, projects: [], costs: [cost({ amount_cents: 100_000 })] });

    expect(s.margemPct).toBeNull();
    expect(s.ticketMedio).toBeNull();
    expect(s.resultado).toBe(-100_000);
    // Existe custo fixo, então 0% de cobertura é resposta — não ausência dela.
    expect(s.coberturaPct).toBe(0);
  });

  it('não mede cobertura quando nenhum custo fixo foi lançado', () => {
    const s = summarize({ ...base, projects: [], costs: [] });
    expect(s.coberturaPct).toBeNull();
  });

  it('mede a cobertura do custo fixo pela recorrência', () => {
    const s = summarize({
      ...base,
      projects: [project({ monthly_fee_cents: 150_000, subscription_active: true })],
      costs: [cost({ kind: 'mensal', amount_cents: 200_000 })],
    });

    expect(s.coberturaPct).toBeCloseTo(75);
  });
});

describe('summarize — ticket, produtividade e carteira', () => {
  it('compara o ticket médio do mês com o do ano', () => {
    const s = summarize({
      ...base,
      costs: [],
      projects: [
        project({ value_cents: 600_000, due_date: '2026-07-10' }),
        project({ value_cents: 200_000, due_date: '2026-03-10' }),
      ],
    });

    expect(s.ticketMedio).toBe(600_000);
    expect(s.ticketMedioAno).toBe(400_000);
  });

  it('divide a receita do mês pelos colaboradores ativos', () => {
    const s = summarize({
      ...base,
      headcount: 4,
      costs: [],
      projects: [project({ value_cents: 800_000 })],
    });

    expect(s.receitaPorColaborador).toBe(200_000);
  });

  it('não divide por zero colaborador', () => {
    const s = summarize({ ...base, headcount: 0, costs: [], projects: [project({ value_cents: 1 })] });
    expect(s.receitaPorColaborador).toBeNull();
  });

  it('conta na carteira só o que não foi finalizado e marca o prazo vencido', () => {
    const s = summarize({
      ...base,
      costs: [],
      projects: [
        project({ value_cents: 400_000, due_date: '2026-08-10' }),
        project({ value_cents: 300_000, due_date: '2026-07-01' }), // vencido
        project({ value_cents: 900_000, due_date: '2026-06-01', finalized_at: '2026-06-02T10:00:00Z' }),
      ],
    });

    expect(s.carteira).toEqual({
      projetos: 2,
      valorCents: 700_000,
      atrasados: 1,
      atrasadoCents: 300_000,
    });
  });
});

describe('summarize — concentração de receita', () => {
  it('agrupa por cliente somando entregas do ano e 12 meses de recorrência ativa', () => {
    const s = summarize({
      ...base,
      costs: [],
      projects: [
        project({ client_id: 'c1', client_name: 'Alfa', value_cents: 600_000 }),
        project({
          client_id: 'c1',
          client_name: 'Alfa',
          value_cents: 0,
          monthly_fee_cents: 50_000,
          subscription_active: true,
        }),
        project({ client_id: 'c2', client_name: 'Beta', value_cents: 200_000 }),
      ],
    });

    // Alfa: 600k + 12×50k = 1.200k · Beta: 200k · total 1.400k
    expect(s.concentracao.topNome).toBe('Alfa');
    expect(s.concentracao.topCents).toBe(1_200_000);
    expect(s.concentracao.clientes).toBe(2);
    expect(s.concentracao.pct).toBeCloseTo((1_200_000 / 1_400_000) * 100);
  });

  it('separa projetos antigos sem client_id pelo nome espelhado', () => {
    const s = summarize({
      ...base,
      costs: [],
      projects: [
        project({ client_id: null, client_name: 'Alfa', value_cents: 100_000 }),
        project({ client_id: null, client_name: ' alfa ', value_cents: 100_000 }),
        project({ client_id: null, client_name: 'Beta', value_cents: 200_000 }),
      ],
    });

    expect(s.concentracao.clientes).toBe(2);
    expect(s.concentracao.topCents).toBe(200_000);
  });

  it('não elege ninguém quando não há receita no ano', () => {
    const s = summarize({ ...base, costs: [], projects: [project({ due_date: '2025-01-10' })] });

    expect(s.concentracao.topNome).toBe('');
    expect(s.concentracao.pct).toBeNull();
  });
});

describe('faixas de saúde', () => {
  it('classifica margem, cobertura e recorrência do maior para o menor', () => {
    expect(saudeMargem(25)).toBe('bom');
    expect(saudeMargem(12)).toBe('atencao');
    expect(saudeMargem(4)).toBe('critico');
    expect(saudeCobertura(120)).toBe('bom');
    expect(saudeCobertura(70)).toBe('atencao');
    expect(saudeRecorrencia(90)).toBe('bom');
    expect(saudeRecorrencia(20)).toBe('critico');
  });

  it('inverte a leitura da concentração — menor é melhor', () => {
    expect(saudeConcentracao(18)).toBe('bom');
    expect(saudeConcentracao(45)).toBe('atencao');
    expect(saudeConcentracao(70)).toBe('critico');
  });

  it('só considera a carteira em dia quando não há nada atrasado', () => {
    expect(saudeAtraso(0)).toBe('bom');
    expect(saudeAtraso(15)).toBe('atencao');
    expect(saudeAtraso(40)).toBe('critico');
  });

  it('fica neutro sem base para o cálculo', () => {
    expect(saudeMargem(null)).toBe('neutro');
    expect(saudeConcentracao(null)).toBe('neutro');
  });
});

it('respeita o primeiro vencimento e separa entrega de recorrência', () => {
  const base = { costs: [], headcount: 1, year: 2026, month: 7, today: '2026-07-10' };
  const projects = [{
    ...project({ monthly_fee_cents: 42000, subscription_active: true, status: 'finalizado' }),
    subscription_first_due_date: '2026-08-05',
  }];
  expect(summarize({ ...base, projects }).mrr).toBe(0);
  expect(summarizeByClient({ ...base, projects })).toEqual([]);
  expect(summarizeByClient({ ...base, projects, month: 8 })[0].receitaRecorrenteCents).toBe(42000);
  const august = summarize({ ...base, projects, month: 8 });
  expect(august.carteira.projetos).toBe(0);
  expect(august.mrr).toBe(42000);
  expect(august.receitaTotalAnterior).toBe(0);
});
