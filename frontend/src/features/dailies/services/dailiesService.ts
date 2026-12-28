import { apiRequest } from '../../../lib/api/client';
import type {
  DailyRepeatRule,
  DailyRowKey,
  DailyTaskRow,
  PostItColorKey,
} from '../../../lib/supabase/database.types';

export interface CreateDailyTaskInput {
  title: string;
  description: string;
  colorKey: PostItColorKey;
  day: string; // yyyy-mm-dd
  rowKey: DailyRowKey;
  projectId: string | null;
  assigneeId: string | null;
  assignedToTeam: boolean;
  /** `HH:MM` ou null. */
  startTime: string | null;
  /** Minutos antes do horário; [] = sem aviso. */
  reminderOffsets: number[];
  reminderNotifyAssignee: boolean;
  reminderPersonalUserId: string | null;
  reminderGroups: string[];
  /** Quem salva confirmou os grupos de cliente da seleção. */
  confirmClientGroups: boolean;
  /** Com regra, cria a série a partir de `day` (sempre em Planejamento). */
  repeat: DailyRepeatRule | null;
}

export type UpdateDailySeriesInput = Omit<CreateDailyTaskInput, 'day' | 'rowKey' | 'repeat'> & {
  repeat: DailyRepeatRule;
};

export interface UpdateDailyTaskInput {
  title?: string;
  description?: string;
  color_key?: PostItColorKey;
  project_id?: string | null;
  assignee_id?: string | null;
  assigned_to_team?: boolean;
  start_time?: string | null;
  reminder_offsets?: number[];
  reminder_notify_assignee?: boolean;
  reminder_personal_user_id?: string | null;
  reminder_groups?: string[];
  confirm_client_groups?: boolean;
}

export interface ReminderGroup {
  jid: string;
  subject: string;
  /** Cliente (ou projeto) do grupo, quando vinculado. */
  client: string | null;
}

/** Post-it que era de um período, não foi concluído nele e seguiu adiante. */
export interface CarriedTask {
  task_id: string;
  /** Dia em que estava planejado. */
  from_day: string;
  title: string;
  color_key: PostItColorKey;
  /** Onde está agora. */
  day: string;
  row_key: DailyRowKey;
  assignee_id: string | null;
  assigned_to_team: boolean;
}

export interface DailyCountRow {
  day: string;
  row_key: DailyRowKey;
  assignee_id: string | null;
  assigned_to_team: boolean;
}

export type SettleAction =
  | { action: 'done' }
  | { action: 'reschedule'; day: string }
  | { action: 'discard' };

/**
 * Post-its de um intervalo fechado de dias, já na ordem de renderização.
 * A tela carrega uma semana por vez — nunca o mês inteiro.
 */
export async function fetchRange(
  startDay: string,
  endDay: string,
  includeOverduePlanning = false,
): Promise<{ tasks: DailyTaskRow[]; carried: CarriedTask[] }> {
  return apiRequest<{ tasks: DailyTaskRow[]; carried: CarriedTask[] }>('/dailies', {
    query: {
      start: startDay,
      end: endDay,
      includeOverduePlanning: includeOverduePlanning ? 'true' : undefined,
    },
  });
}

/** Linhas cruas do período, só para contar por semana nas abas. */
export async function fetchCounts(startDay: string, endDay: string): Promise<DailyCountRow[]> {
  const data = await apiRequest<{ rows: DailyCountRow[] }>('/dailies/stats', {
    query: { start: startDay, end: endDay },
  });
  return data.rows;
}

/** Feito, remarcar ou descartar post-its em Planejamento, numa transação só. */
export async function settleDailyTasks(ids: string[], action: SettleAction): Promise<string[]> {
  const data = await apiRequest<{ settled: string[] }>('/dailies/settle', {
    method: 'POST',
    body: { ids, ...action },
  });
  return data.settled;
}

/** Ids de quem tem WhatsApp verificado e pode receber aviso (sem o número). */
export async function fetchReminderRecipients(): Promise<Set<string>> {
  const data = await apiRequest<{ userIds: string[] }>('/dailies/reminder-recipients');
  return new Set(data.userIds);
}

/** Grupos do WhatsApp conectado, marcando os que são de cliente. */
export async function fetchReminderGroups(): Promise<ReminderGroup[]> {
  const data = await apiRequest<{ groups: ReminderGroup[] }>('/dailies/reminder-groups');
  return data.groups;
}

/** Criação via RPC: a posição final é calculada sob lock da célula. */
export async function createDailyTask(input: CreateDailyTaskInput): Promise<string> {
  const data = await apiRequest<{ id: string }>('/dailies', { method: 'POST', body: input });
  return data.id;
}

export async function updateDailyTask(id: string, patch: UpdateDailyTaskInput): Promise<void> {
  await apiRequest(`/dailies/${id}`, { method: 'PATCH', body: patch });
}

/** "Esta e as próximas": regrava a série a partir desta ocorrência. */
export async function updateDailySeries(id: string, input: UpdateDailySeriesInput): Promise<void> {
  await apiRequest(`/dailies/${id}/series`, { method: 'PUT', body: input });
}

/** `series` encerra a repetição a partir desta ocorrência. */
export async function deleteDailyTask(id: string, scope: 'one' | 'series' = 'one'): Promise<void> {
  await apiRequest(`/dailies/${id}`, {
    method: 'DELETE',
    query: { scope: scope === 'series' ? 'series' : undefined },
  });
}

/**
 * Move entre células (dia e/ou linha) reindexando origem e destino numa
 * transação só — mesma estratégia do `move_project` do Kanban.
 */
export async function moveDailyTask(
  id: string,
  toDay: string,
  toRow: DailyRowKey,
  toIndex?: number,
): Promise<void> {
  await apiRequest(`/dailies/${id}/move`, {
    method: 'POST',
    body: { day: toDay, rowKey: toRow, index: toIndex },
  });
}
