import type { Pool } from 'pg';
import { env } from '../env';
import { countedHeading, messageText } from '../whatsapp/messageFormat';
import { buildList, fetchFollowupRows, followupLines, followupLink, followupSummary, needsAction, statusTask,
  type FollowupSummary } from '../followup/followup';

interface Task { title: string; day: string; row_key: string; project_name: string | null }
interface Project { name: string; due_date: string }
interface Assignment { name: string }

export interface PersonalDigest {
  date: string;
  name: string;
  tasks: Task[];
  projects: Project[];
  assignments: Assignment[];
  /** Acompanhamento dos projetos atribuídos; ausente se a consulta falhar. */
  followup?: FollowupSummary;
  /** A lista fica no Atendimento, que é só de admin: o link só vai para admin. */
  isAdmin?: boolean;
  /** Clientes em que a pessoa é a responsável principal e precisa avisar o status. */
  statusTasks?: Array<{ client: string; task: string }>;
}

/** Só lê trabalho atribuído ao destinatário. Nenhuma consulta financeira entra aqui. */
export async function collectPersonalDigest(db: Pick<Pool, 'query'>, userId: string, date: string, name: string, now: Date): Promise<PersonalDigest> {
  const taskSelect = `select t.title, t.day::text, t.row_key, p.name as project_name
     from public.daily_tasks t left join public.projects p on p.id = t.project_id
    where t.assignee_id = $1 and `;
  const followup = followupSummary(db, userId, now).catch(() => undefined);
  const statusTasks = fetchFollowupRows(db, null)
    .then((rows) => buildList(rows, now).filter((item) => needsAction(item) && item.leadId === userId)
      .map((item) => ({ client: item.clientName, task: statusTask(item) })))
    .catch(() => undefined);
  const role = db.query<{ role: string }>('select role from public.profiles where id = $1', [userId])
    .then((r) => r.rows[0]?.role === 'admin').catch(() => false);
  const [today, overdue, projects, assignments] = await Promise.all([
    db.query<Task>(
      `${taskSelect}t.day = $2::date order by t.position, t.id limit 6`, [userId, date]),
    db.query<Task>(
      `${taskSelect}t.day < $2::date and t.row_key = 'planejamento'
       order by t.day desc, t.position, t.id limit 6`, [userId, date]),
    db.query<Project>(
      `select p.name, p.due_date::text from public.project_assignees pa
         join public.projects p on p.id = pa.project_id
        where pa.user_id = $1 and p.archived_at is null and p.status <> 'finalizado'
          and p.due_date <= $2::date + 7
        order by case when p.due_date >= $2::date then 0 else 1 end,
          p.due_date, p.id limit 6`, [userId, date]),
    db.query<Assignment>(
      `select p.name from public.project_assignees pa
         join public.projects p on p.id = pa.project_id
        where pa.user_id = $1 and p.archived_at is null
          and pa.assigned_at >= (($2::date - 1)::timestamp at time zone 'America/Sao_Paulo')
          and pa.assigned_at <= $3::timestamptz
        order by pa.assigned_at desc, p.id limit 6`, [userId, date, now]),
  ]);
  return { date, name, tasks: [...today.rows, ...overdue.rows],
    projects: projects.rows, assignments: assignments.rows, followup: await followup, statusTasks: await statusTasks,
    isAdmin: await role };
}

function clean(value: string): string {
  return messageText(value).slice(0, 90);
}

function dateLabel(date: string): string {
  return date.split('-').reverse().join('/');
}

function list<T>(items: T[], describe: (item: T) => string): string {
  const lines = items.slice(0, 5).map((item) => `• ${describe(item)}`);
  if (items.length > 5) lines.push('• E mais tarefas ou projetos no painel.');
  return lines.join('\n');
}

export function renderPersonalDigest(digest: PersonalDigest): string {
  const firstName = clean(digest.name).split(' ')[0] || 'equipe';
  const today = digest.tasks.filter((task) => task.day === digest.date);
  const overdue = digest.tasks.filter((task) => task.day < digest.date);
  const taskLine = (task: Task) => `${clean(task.title)}${task.project_name ? ` · ${clean(task.project_name)}` : ''}`;
  const sections = [`*Seu dia na Tenka · ${dateLabel(digest.date)}*`, `Bom dia, ${firstName}!`];
  if (today.length) sections.push(`*Tarefas de hoje*\n${list(today, (task) => `${taskLine(task)} (${task.row_key === 'execucao' ? 'execução' : 'planejamento'})`)}`);
  if (overdue.length) sections.push(`*Planejamento atrasado*\n${list(overdue, taskLine)}`);
  if (digest.projects.length) sections.push(`*Prazos dos seus projetos*\n${list(digest.projects, (project) => `${clean(project.name)} · ${dateLabel(project.due_date)}${project.due_date < digest.date ? ' (atrasado)' : ''}`)}`);
  if (digest.assignments.length) sections.push(`*Novas atribuições*\n${list(digest.assignments, (project) => clean(project.name))}`);
  // Responsável principal: a lista com nome (resumo pessoal é privado).
  if (digest.statusTasks?.length) {
    const visible = digest.statusTasks.slice(0, 5).map((t) => `*${clean(t.client)}* — ${t.task}`);
    if (digest.statusTasks.length > visible.length) {
      visible.push(`+${digest.statusTasks.length - visible.length} em Acompanhamento`);
    }
    sections.push(`❤️ ${countedHeading('Acompanhamento', digest.statusTasks.length)}`, ...visible);
  }
  const followup = digest.statusTasks ? [] : digest.followup ? followupLines(digest.followup) : [];
  if (followup.length) {
    const link = digest.isAdmin ? followupLink(env.panelUrl) : null;
    const lines = followup.map((line) => `• ${line}`).join('\n');
    sections.push(`❤️ *Acompanhamento de clientes*\n${lines}${link ? `\n\nVer acompanhamento — ${link}` : ''}`);
  }
  if (sections.length === 2) sections.push('Você não tem tarefas atribuídas nem prazos de projetos próximos.');
  return sections.join('\n\n');
}
