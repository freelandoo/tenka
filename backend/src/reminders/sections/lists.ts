import { buildList, fetchFollowupRows, needsAction, statusTask } from '../../followup/followup';
import { countedHeading, messageText } from '../../whatsapp/messageFormat';
import { plural } from './format';
import type { SectionModule } from './types';

const ddmm = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;

export const projectsList: SectionModule = {
  key: 'projects_list', title: '📁 Projetos em aberto', source: 'projects',
  daily: {
    metrics: [['projects_open', 'Projetos em aberto', 'count']],
    async load({ db, date, timeZone }) {
      const { rows } = await db.query<{ name: string; status: string; due: string; late: number; started: string | null; registered: string }>(
        `select p.name, p.status, to_char(p.due_date, 'YYYY-MM-DD') as due, ($1::date - p.due_date)::int as late,
                to_char(started.at at time zone $2, 'YYYY-MM-DD') as started,
                to_char(p.created_at at time zone $2, 'YYYY-MM-DD') as registered
           from public.projects p
           left join lateral (
             select min(a.created_at) as at from public.project_activity a
              where a.project_id = p.id and a.action in ('status_alterado', 'projeto_reaberto')
                and a.metadata->>'to' = 'em_andamento'
           ) started on true
          where p.archived_at is null and p.status <> 'finalizado'
          order by p.due_date, p.name, p.id`, [date, timeZone]);
      const lines = rows.map((row) => [
        `*${messageText(row.name)}*`,
        `Entrega ${ddmm(row.due)}` + (row.late > 0 ? ` · ${plural(row.late, 'dia', 'dias')} de atraso` : ''),
        (row.started ? `Início ${ddmm(row.started)}` : `Cadastro ${ddmm(row.registered)}`)
          + (row.status === 'inicio' ? ' · Começando' : ''),
      ].join('\n'));
      return { values: { projects_open: rows.length }, lines };
    },
    compact(items, lines) {
      const open = items[0]?.value ?? null;
      if (open === null) return ['📁 *Projetos em aberto* — indisponível'];
      if (!open) return ['📁 *Projetos em aberto* — nenhum'];
      return [`📁 ${countedHeading('Projetos em aberto', open)}\n\n${lines.join('\n\n')}`];
    },
  },
};

interface Task {
  title: string; day: string; owner: string; name: string; admin: boolean; late: boolean;
  series_id: string | null; carries: number;
}

/** Repetição atrasada vira uma linha só: cinco dias sem registro não são cinco assuntos. */
function groupLate(tasks: Task[]): Array<{ text: string; count: number }> {
  const groups = new Map<string, Task[]>();
  tasks.forEach((task, index) => {
    const key = task.late && task.series_id ? task.series_id : `avulsa-${index}`;
    groups.set(key, [...(groups.get(key) ?? []), task]);
  });
  return [...groups.values()].map((group) => {
    const first = group[0]!;
    const detail = group.length > 1 ? ` — ${group.length} vezes desde ${ddmm(first.day)}`
      : (first.late ? ` — ${ddmm(first.day)}` : '')
        + (first.carries ? ` · adiada ${plural(first.carries, 'vez', 'vezes')}` : '');
    return { text: `• ${messageText(first.title)}${detail}`, count: group.length };
  });
}

function taskBlock(title: string, tasks: Task[]): string[] {
  if (!tasks.length) return [];
  const groups = groupLate(tasks);
  const visible = groups.slice(0, 5).map((group) => group.text);
  const hidden = groups.slice(5).reduce((sum, group) => sum + group.count, 0);
  if (hidden) visible.push(`+${hidden} no painel`);
  return [[countedHeading(title, tasks.length), ...visible].join('\n')];
}

export const dailiesList: SectionModule = {
  key: 'agenda_list', title: '🗓️ Diárias', source: 'dailies',
  daily: {
    metrics: [['tasks_pending', 'Diárias pendentes', 'count'], ['status_pending', 'Clientes para avisar o status', 'count']],
    async load({ db, date, now }) {
      const [followup, { rows }] = await Promise.all([
        fetchFollowupRows(db, null).then((rows) => buildList(rows, now).filter(needsAction)).catch(() => null),
        db.query<Task>(
          `select t.title, to_char(t.day, 'YYYY-MM-DD') as day, t.series_id,
                  case when t.assigned_to_team then 'equipe' else coalesce(t.assignee_id::text, '') end as owner,
                  case when t.assigned_to_team then 'Equipe' else coalesce(pr.name, 'Sem responsável') end as name,
                  (select count(*)::int from public.daily_task_carries c where c.task_id = t.id) as carries,
                  coalesce(pr.role = 'admin', false) as admin, t.day < $1::date as late
             from public.daily_tasks t left join public.profiles pr on pr.id = t.assignee_id
            where t.row_key = 'planejamento' and t.day <= $1::date
            order by t.day, t.position, t.created_at`, [date]),
      ]);
      const people = new Map<string, { name: string; admin: boolean; late: Task[]; today: Task[] }>();
      for (const task of rows) {
        const person = people.get(task.owner) ?? { name: task.name, admin: task.admin, late: [], today: [] };
        (task.late ? person.late : person.today).push(task);
        people.set(task.owner, person);
      }
      const lines = [...people.values()].sort((a, b) => Number(b.admin) - Number(a.admin)
        || b.late.length - a.late.length || b.today.length - a.today.length || a.name.localeCompare(b.name))
        .flatMap((p) => [`🗓️ *${messageText(p.name)} · Diárias*`, ...taskBlock('Atrasadas', p.late), ...taskBlock('Hoje', p.today)]);
      const clients = new Map<string | null, { name: string; lines: string[] }>();
      for (const item of followup ?? []) {
        const person = clients.get(item.leadId) ?? { name: item.leadName ?? 'Sem responsável', lines: [] };
        person.lines.push(`*${messageText(item.clientName)}* — ${statusTask(item)}`);
        clients.set(item.leadId, person);
      }
      const followupGroups = [...clients.values()];
      const unassigned = clients.get(null);
      if (unassigned) followupGroups.splice(followupGroups.indexOf(unassigned), 1);
      if (unassigned) followupGroups.push(unassigned);
      for (const group of followupGroups) {
        const visible = group.lines.slice(0, 5);
        if (group.lines.length > visible.length) visible.push(`+${group.lines.length - visible.length} em Acompanhamento`);
        lines.push(`❤️ ${countedHeading(`Acompanhamento · ${messageText(group.name)}`, group.lines.length)}`, ...visible);
      }
      if (followup === null) lines.push('❤️ *Acompanhamento* — indisponível');
      return { values: { tasks_pending: rows.length, status_pending: followup?.length ?? null }, lines };
    },
    compact(items, lines) {
      const pending = items.find((item) => item.key === 'tasks_pending')?.value ?? null;
      if (pending === null) return ['🗓️ *Diárias* — indisponível'];
      return lines.length ? [lines.join('\n\n')] : ['🗓️ *Diárias* — nada para hoje'];
    },
  },
};
