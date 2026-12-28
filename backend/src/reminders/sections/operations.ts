import { followupLines, followupSummary, type FollowupSummary } from '../../followup/followup';
import { listCollections } from '../../collections/list';
import { messageText } from '../../whatsapp/messageFormat';
import { pick, plural } from './format';
import type { ReminderIndicator } from '../contracts';
import type { SectionModule } from './types';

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
      // A lista mostra o mês inteiro para planejar; o relatório conta só a régua (até 7 dias).
      const entries = (await listCollections(db, date)).filter((entry) => entry.bucket !== 'mes');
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
    compact(items) {
      if (items.some((item) => item.value === null)) return ['📨 Cobrança: indisponível'];
      const n = (key: string) => Number(pick(items, key) ?? 0);
      const notify = n('collections_to_notify');
      const late30 = n('collections_late_30');
      if (!notify) return ['📨 Cobrança: nada urgente hoje'];
      return [`📨 Cobrar hoje: ${plural(notify, 'cliente', 'clientes')}`,
        ...(late30 ? [`Na carteira, ${plural(late30, 'cliente', 'clientes')} com mais de 30 dias de atraso.`] : [])];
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
    compact(items) {
      const sent = pick(items, 'collections_sent_week');
      const late30 = pick(items, 'collections_late_30_now');
      if (sent === null || late30 === null) return ['📨 Cobrança: indisponível'];
      return [`📨 Cobrança: ${plural(sent, 'aviso enviado', 'avisos enviados')}${late30 ? ` · ${late30} com +30 dias de atraso` : ''}`];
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
    compact(items) {
      const running = pick(items, 'projects_in_progress');
      if (running === null) return ['📁 Projetos: indisponível'];
      const late = Number(pick(items, 'projects_late') ?? 0);
      const delivered = Number(pick(items, 'projects_finalized_yesterday') ?? 0);
      return [`📁 Projetos: ${running} em andamento${late ? ` · ${late} com prazo vencido` : ''}`
        + (delivered ? ` · ${plural(delivered, 'entregue', 'entregues')} ontem` : '')];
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
    compact(items) {
      if (items.some((item) => item.value === null)) return ['📁 Projetos: indisponível'];
      const n = (key: string) => Number(pick(items, key));
      return [`📁 Projetos: ${plural(n('projects_started_week'), 'novo', 'novos')} · ${plural(n('projects_finalized_week'), 'entregue', 'entregues')}`
        + ` · ${n('projects_in_progress_now')} em andamento`];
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
        `select case when t.assigned_to_team then 'Equipe' else coalesce(pr.name, 'Sem responsável') end as name,
                count(*) filter (where t.day = $1::date)::int as today,
                count(*) filter (where t.day < $1::date)::int as overdue
           from public.daily_tasks t left join public.profiles pr on pr.id = t.assignee_id
          where t.row_key = 'planejamento' and t.day <= $1::date
          group by 1 order by 1`, [date]).catch(() => null);
      const perPerson = (people?.rows ?? []).filter((p) => p.today > 0 || p.overdue > 0)
        .sort((a, b) => b.overdue - a.overdue || b.today - a.today)
        .map((p) => `• ${messageText(p.name)} — ${[p.today ? `${p.today} hoje` : '', p.overdue ? plural(p.overdue, 'atrasada', 'atrasadas') : '']
          .filter(Boolean).join(', ')}`);
      return { values: rows[0]!, lines: perPerson };
    },
    compact(items, lines) {
      if (items.some((item) => item.value === null)) return ['🗓️ Tarefas: indisponível'];
      return [`🗓️ Tarefas: ${pick(items, 'tasks_today') ?? 0} para hoje · ${plural(Number(pick(items, 'tasks_overdue') ?? 0), 'atrasada', 'atrasadas')}`, ...lines];
    },
  },
  weekly: {
    metrics: [
      ['tasks_done_week', 'Feitas na semana', 'count'],
      ['tasks_carried_week', 'Levadas para outra semana', 'count'],
      ['tasks_overdue_now', 'Atrasadas acumuladas', 'count'],
    ],
    async load({ db, date, week }) {
      const [totals, people] = await Promise.all([
        db.query<Record<string, number>>(
          `select count(*) filter (where row_key = 'execucao' and day >= $1::date and day < $2::date)::int as tasks_done_week,
                  count(*) filter (where row_key = 'planejamento' and day < $3::date)::int as tasks_overdue_now,
                  (select count(*) from public.daily_task_carries
                    where from_day >= $1::date and from_day < $2::date and to_day >= $2::date)::int as tasks_carried_week
             from public.daily_tasks`, [week.from, week.to, date]),
        db.query<{ name: string; done: number }>(
          `select case when t.assigned_to_team then 'Equipe' else coalesce(pr.name, 'Sem responsável') end as name,
                  count(*)::int as done
             from public.daily_tasks t left join public.profiles pr on pr.id = t.assignee_id
            where t.row_key = 'execucao' and t.day >= $1::date and t.day < $2::date
            group by 1 order by 2 desc, 1`, [week.from, week.to]).catch(() => null),
      ]);
      const list = people?.rows.map((p) => `• ${messageText(p.name)} — ${plural(p.done, 'feita', 'feitas')}`);
      return { values: totals.rows[0]!, lines: list ?? [] };
    },
    compact(items, lines) {
      if (items.some((item) => item.value === null)) return ['🗓️ Diárias: indisponível'];
      const carried = Number(pick(items, 'tasks_carried_week'));
      return [`🗓️ Diárias: ${plural(Number(pick(items, 'tasks_done_week')), 'feita', 'feitas')}`
        + (carried ? ` · ${plural(carried, 'levada adiante', 'levadas adiante')}` : '')
        + ` · ${plural(Number(pick(items, 'tasks_overdue_now')), 'atrasada', 'atrasadas')}`, ...lines];
    },
  },
};

/** Frases do Acompanhamento com ocorrência; null se a fonte não respondeu. */
function followupOccurrences(items: ReminderIndicator[]): string[] | null {
  const summary = {
    production: pick(items, 'followup_production'), delivered: pick(items, 'followup_delivered'),
    deliveredLate: pick(items, 'followup_delivered_late'), unlinked: pick(items, 'followup_unlinked'),
  };
  if (Object.values(summary).some((v) => v === null)) return null;
  return followupLines(summary as FollowupSummary);
}

/** Acompanhamento numa linha: só o que tem ocorrência. */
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
    compact(items) {
      const lines = followupOccurrences(items);
      if (!lines) return ['❤️ Acompanhamento: indisponível'];
      return lines.length ? ['❤️ *Acompanhamento*', ...lines.map((line) => `• ${line}`)]
        : ['❤️ Acompanhamento: ninguém esperando contato'];
    },
  },
};
