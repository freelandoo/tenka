import { plural } from './format';
import type { SectionModule } from './types';

/**
 * Listas com nome para a mensagem "Projetos e diárias" (segunda mensagem da
 * manhã, separada do resumo curto). Diferente das outras seções, mostram nome
 * de projeto e título de tarefa: o grupo é só da equipe (decisão de 02/12/2026).
 */

const ddmm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const MAX_PER_LIST = 5;

/** Até MAX_PER_LIST linhas; o excedente vira "+N …". */
function capped(lines: string[], rest: (n: number) => string): string[] {
  return lines.length > MAX_PER_LIST
    ? [...lines.slice(0, MAX_PER_LIST), rest(lines.length - MAX_PER_LIST)] : lines;
}

const stages = [['em_andamento', 'Em andamento'], ['inicio', 'Começando']] as const;

export const projectsList: SectionModule = {
  key: 'projects_list', title: '📁 Projetos em aberto', source: 'projects',
  daily: {
    metrics: [['projects_open', 'Projetos em aberto', 'count']],
    async load({ db, date }) {
      const { rows } = await db.query<{ name: string; status: string; due: string; late: number }>(
        `select name, status, to_char(due_date, 'YYYY-MM-DD') as due, ($1::date - due_date)::int as late
           from public.projects
          where archived_at is null and status <> 'finalizado'
          order by due_date, name`, [date]);
      const lines = stages.flatMap(([status, label]) => {
        const group = rows.filter((row) => row.status === status);
        return group.length ? [`_${label}_`, ...group.map((row) => `• ${row.name} — entrega ${ddmm(row.due)}`
          + (row.late > 0 ? ` ⚠️ ${plural(row.late, 'dia', 'dias')} atrasado` : ''))] : [];
      });
      return { values: { projects_open: rows.length }, lines };
    },
    compact(items, lines) {
      const open = items[0]?.value ?? null;
      if (open === null) return ['', '📁 *Projetos em aberto*: indisponível'];
      if (!open) return ['', '📁 *Projetos em aberto*: nenhum'];
      return ['', `📁 *Projetos em aberto (${open})*`, ...lines];
    },
  },
};

interface Task { title: string; day: string; name: string; admin: boolean; late: boolean }

export const dailiesList: SectionModule = {
  key: 'agenda_list', title: '🗓️ Diárias', source: 'dailies',
  daily: {
    metrics: [['tasks_pending', 'Diárias pendentes', 'count']],
    async load({ db, date }) {
      const { rows } = await db.query<Task>(
        `select t.title, to_char(t.day, 'YYYY-MM-DD') as day, coalesce(pr.name, 'Sem responsável') as name,
                coalesce(pr.role = 'admin', false) as admin, t.day < $1::date as late
           from public.daily_tasks t left join public.profiles pr on pr.id = t.assignee_id
          where t.row_key = 'planejamento' and t.day <= $1::date
          order by t.day, t.position, t.created_at`, [date]);
      const people = [...new Set(rows.map((row) => row.name))].map((name) => {
        const tasks = rows.filter((row) => row.name === name);
        return { name, admin: tasks[0]!.admin, late: tasks.filter((t) => t.late), today: tasks.filter((t) => !t.late) };
      }).sort((a, b) => Number(b.admin) - Number(a.admin) || b.late.length - a.late.length
        || b.today.length - a.today.length || a.name.localeCompare(b.name));
      const lines = people.flatMap((p) => [
        '',
        `*${p.name}* — ${[p.late.length ? plural(p.late.length, 'atrasada', 'atrasadas') : '',
          p.today.length ? `${p.today.length} hoje` : ''].filter(Boolean).join(' · ')}`,
        ...capped(p.late.map((t) => `⏰ ${t.title} (${ddmm(t.day)})`), (n) => `+${plural(n, 'atrasada', 'atrasadas')}`),
        ...capped(p.today.map((t) => `▫️ ${t.title}`), (n) => `+${n} para hoje`),
      ]);
      return { values: { tasks_pending: rows.length }, lines };
    },
    compact(items, lines) {
      const pending = items[0]?.value ?? null;
      if (pending === null) return ['', '🗓️ *Diárias*: indisponível'];
      if (!pending) return ['', '🗓️ *Diárias*: nada para hoje 🎉'];
      return ['', '🗓️ *Diárias*', ...lines];
    },
  },
};
