import { followupLines, followupLink, followupSummary, type FollowupSummary } from '../../followup/followup';
import { env } from '../../env';
import { listCollections } from '../../collections/list';
import { panelLink, pick } from './format';
import type { ReminderIndicator } from '../contracts';
import type { SectionModule } from './types';

const valueOf = (items: ReminderIndicator[], key: string) => items.find((item) => item.key === key)?.value ?? null;
/** Só as linhas com ocorrência; se nenhuma, a frase de "tudo em dia". */
const occurrences = (items: ReminderIndicator[], empty: string, link: string | null) => {
  if (items.some((item) => item.value === null)) return '• Indisponível';
  const lines = items.filter((item) => Number(item.value) > 0).map((item) => `• ${item.label}: ${item.value}`);
  if (!lines.length) return `• ${empty}`;
  return lines.join('\n') + (link ? `\nLista: ${link}` : '');
};

/**
 * Cobranças de clientes: quantidade de clientes (nunca nomes) por faixa de
 * atraso e de vencimento. Usa a mesma régua da aba Atendimento → Cobranças.
 */
export const collections: SectionModule = {
  key: 'billing_links', title: '📨 Cobranças (clientes)', source: 'finance',
  daily: {
    metrics: [
      ['collections_late_30', 'Atrasados há mais de 30 dias', 'count'],
      ['collections_late_8_30', 'Atrasados há mais de 7 dias', 'count'],
      ['collections_late_1_7', 'Atrasados há até 7 dias', 'count'],
      ['collections_today', 'Vencem hoje', 'count'],
      ['collections_week', 'Vencem nos próximos 7 dias', 'count'],
      ['collections_to_notify', 'Para avisar hoje', 'count'],
    ],
    async load({ db, date }) {
      const entries = await listCollections(db, date);
      const count = (test: (days: number) => boolean) => entries.filter((entry) => test(entry.days)).length;
      return { values: {
        collections_late_30: count((d) => d < -30),
        collections_late_8_30: count((d) => d >= -30 && d < -7),
        collections_late_1_7: count((d) => d >= -7 && d < 0),
        collections_today: count((d) => d === 0),
        collections_week: count((d) => d > 0),
        collections_to_notify: entries.filter((entry) => !entry.sentAt).length,
      } };
    },
    render: (items) => occurrences(items, 'Nenhuma cobrança pendente.', panelLink('/painel/atendimento?aba=cobrancas')),
    compact(items) {
      if (items.some((item) => item.value === null)) return ['📨 Cobranças: indisponível'];
      const n = (key: string) => Number(pick(items, key) ?? 0);
      const notify = n('collections_to_notify');
      const late = n('collections_late_30') + n('collections_late_8_30') + n('collections_late_1_7');
      const head = notify ? `📨 Cobrar hoje: ${notify} ${notify === 1 ? 'cliente' : 'clientes'}` : '📨 Cobranças: ninguém para avisar hoje';
      const tail = late ? ` · ${late} em atraso${n('collections_late_30') ? ` (${n('collections_late_30')} há +30 dias)` : ''}` : '';
      const link = notify ? panelLink('/painel/atendimento?aba=cobrancas') : null;
      return [head + tail, ...(link ? [`Lista: ${link}`] : [])];
    },
  },
  weekly: {
    metrics: [
      ['collections_sent_week', 'Avisos enviados na semana', 'count'],
      ['collections_confirmed_week', 'Confirmados pelo WhatsApp', 'count'],
      ['collections_late_30_now', 'Atrasados há mais de 30 dias (hoje)', 'count'],
    ],
    async load({ db, date, timeZone, week }) {
      const [sent, entries] = await Promise.all([
        db.query<{ sent: number; confirmed: number }>(
          `select count(*)::int as sent, count(*) filter (where sent_via = 'whatsapp')::int as confirmed
             from public.collection_contacts
            where (sent_at at time zone $3)::date >= $1::date and (sent_at at time zone $3)::date < $2::date`,
          [week.from, week.to, timeZone]),
        listCollections(db, date),
      ]);
      return { values: {
        collections_sent_week: sent.rows[0]!.sent, collections_confirmed_week: sent.rows[0]!.confirmed,
        collections_late_30_now: entries.filter((entry) => entry.days < -30).length,
      } };
    },
  },
};

/** Projetos: andamento, entregas e prazos. Finalização vem do histórico do projeto. */
export const projects: SectionModule = {
  key: 'projects', title: '📁 Projetos', source: 'projects',
  daily: {
    metrics: [
      ['projects_in_progress', 'Em andamento', 'count'],
      ['projects_starting', 'Começando', 'count'],
      ['projects_finalized_yesterday', 'Finalizados ontem', 'count'],
      ['projects_finalized_month', 'Finalizados no mês', 'count'],
      ['projects_late', 'Com prazo de entrega vencido', 'count'],
    ],
    async load({ db, date, yesterday, timeZone }) {
      const [board, finalized] = await Promise.all([
        db.query<Record<string, number>>(
          `select count(*) filter (where status = 'em_andamento')::int as projects_in_progress,
                  count(*) filter (where status = 'inicio')::int as projects_starting,
                  count(*) filter (where status <> 'finalizado' and due_date < $1::date)::int as projects_late
             from public.projects where archived_at is null`, [date]),
        db.query<Record<string, number>>(
          `select count(distinct project_id) filter (where day = $2::date)::int as projects_finalized_yesterday,
                  count(distinct project_id) filter (where day >= date_trunc('month', $1::date)::date)::int as projects_finalized_month
             from (select project_id, (created_at at time zone $3)::date as day from public.project_activity
                    where action = 'projeto_finalizado') a
            where day <= $1::date`, [date, yesterday, timeZone]),
      ]);
      return { values: { ...board.rows[0]!, ...finalized.rows[0]! } };
    },
  },
  weekly: {
    metrics: [
      ['projects_started_week', 'Iniciados na semana', 'count'],
      ['projects_finalized_week', 'Finalizados na semana', 'count'],
      ['projects_in_progress_now', 'Em andamento agora', 'count'],
    ],
    async load({ db, timeZone, week }) {
      const { rows } = await db.query<Record<string, number>>(
        `select (select count(*) from public.projects
                  where (created_at at time zone $3)::date >= $1::date and (created_at at time zone $3)::date < $2::date)::int
                  as projects_started_week,
                (select count(distinct project_id) from public.project_activity where action = 'projeto_finalizado'
                  and (created_at at time zone $3)::date >= $1::date and (created_at at time zone $3)::date < $2::date)::int
                  as projects_finalized_week,
                (select count(*) from public.projects where archived_at is null and status = 'em_andamento')::int
                  as projects_in_progress_now`, [week.from, week.to, timeZone]);
      return { values: rows[0]! };
    },
  },
};

/**
 * Diárias: linha Execução = feita; Planejamento = a fazer (atrasada se o dia
 * já passou). "Por pessoa" usa o nome de quem é da equipe.
 */
export const dailies: SectionModule = {
  key: 'agenda', title: '🗓️ Diárias', source: 'dailies',
  daily: {
    metrics: [
      ['tasks_done_yesterday', 'Feitas ontem', 'count'],
      ['tasks_today', 'Para hoje', 'count'],
      ['tasks_overdue', 'Atrasadas', 'count'],
    ],
    async load({ db, date, yesterday }) {
      const { rows } = await db.query<Record<string, number>>(
        `select count(*) filter (where day = $2::date and row_key = 'execucao')::int as tasks_done_yesterday,
                count(*) filter (where day = $1::date and row_key = 'planejamento')::int as tasks_today,
                count(*) filter (where day < $1::date and row_key = 'planejamento')::int as tasks_overdue
           from public.daily_tasks where day <= $1::date`, [date, yesterday]);
      const people = await db.query<{ name: string; today: number; overdue: number }>(
        `select coalesce(pr.name, 'Sem responsável') as name,
                count(*) filter (where t.day = $1::date)::int as today,
                count(*) filter (where t.day < $1::date)::int as overdue
           from public.daily_tasks t left join public.profiles pr on pr.id = t.assignee_id
          where t.row_key = 'planejamento' and t.day <= $1::date
          group by 1 order by 1`, [date]).catch(() => null);
      const byPerson = (field: 'today' | 'overdue') => (people?.rows ?? []).filter((p) => p[field] > 0)
        .sort((a, b) => b[field] - a[field]).map((p) => `${p.name} ${p[field]}`).join(' · ');
      const overdue = byPerson('overdue');
      const today = byPerson('today');
      return { values: rows[0]!, lines: [
        ...(overdue ? [`Atrasadas: ${overdue}`] : []), ...(today ? [`Para hoje: ${today}`] : []),
      ] };
    },
    compact(items, lines) {
      if (items.some((item) => item.value === null)) return ['🗓️ Tarefas: indisponível'];
      return [`🗓️ Tarefas: ${pick(items, 'tasks_today') ?? 0} para hoje · ${pick(items, 'tasks_overdue') ?? 0} atrasadas`, ...lines];
    },
  },
  weekly: {
    metrics: [
      ['tasks_done_week', 'Feitas na semana', 'count'],
      ['tasks_overdue_now', 'Atrasadas acumuladas', 'count'],
    ],
    async load({ db, date, week }) {
      const [totals, people] = await Promise.all([
        db.query<Record<string, number>>(
          `select count(*) filter (where row_key = 'execucao' and day >= $1::date and day < $2::date)::int as tasks_done_week,
                  count(*) filter (where row_key = 'planejamento' and day < $3::date)::int as tasks_overdue_now
             from public.daily_tasks`, [week.from, week.to, date]),
        db.query<{ name: string; done: number }>(
          `select coalesce(pr.name, 'Sem responsável') as name, count(*)::int as done
             from public.daily_tasks t left join public.profiles pr on pr.id = t.assignee_id
            where t.row_key = 'execucao' and t.day >= $1::date and t.day < $2::date
            group by 1 order by 2 desc, 1`, [week.from, week.to]).catch(() => null),
      ]);
      const list = people?.rows.map((p) => `${p.name} ${p.done}`).join(' · ');
      return { values: totals.rows[0]!, lines: list ? [`Por pessoa: ${list}`] : [] };
    },
  },
};

/** Frases do Acompanhamento com ocorrência; null se a fonte não respondeu. */
function followupOccurrences(items: ReminderIndicator[]): string[] | null {
  const summary = {
    production: valueOf(items, 'followup_production'), delivered: valueOf(items, 'followup_delivered'),
    deliveredLate: valueOf(items, 'followup_delivered_late'), unlinked: valueOf(items, 'followup_unlinked'),
  };
  if (Object.values(summary).some((v) => v === null)) return null;
  return followupLines(summary as FollowupSummary);
}

/** Acompanhamento é resumido: só as linhas com ocorrência e o link da lista. */
export const followup: SectionModule = {
  key: 'followup', title: '🤝 Acompanhamento', source: 'projects',
  daily: {
    metrics: [
      ['followup_production', 'Sites em produção sem mensagem nossa', 'count'],
      ['followup_delivered', 'Clientes entregues para contatar', 'count'],
      ['followup_delivered_late', 'Entregues há 14+ dias sem contato', 'count'],
      ['followup_unlinked', 'Projetos sem conversa vinculada', 'count'],
    ],
    async load({ db, now }) {
      const summary = await followupSummary(db, null, now);
      return { values: {
        followup_production: summary.production, followup_delivered: summary.delivered,
        followup_delivered_late: summary.deliveredLate, followup_unlinked: summary.unlinked,
      } };
    },
    render(items) {
      const lines = followupOccurrences(items);
      if (!lines) return '• Indisponível';
      if (!lines.length) return '• Nenhum cliente esperando contato.';
      const link = followupLink(env.panelUrl);
      return lines.map((line) => `• ${line}`).join('\n') + (link ? `\nLista: ${link}` : '');
    },
    compact(items) {
      const lines = followupOccurrences(items);
      if (!lines) return ['🤝 Acompanhamento: indisponível'];
      return [`🤝 Acompanhamento: ${lines.length ? lines.join(' · ') : 'ninguém esperando contato'}`];
    },
  },
};
