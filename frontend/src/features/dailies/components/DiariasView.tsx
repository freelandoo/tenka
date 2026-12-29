import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type {
  DailyRowKey,
  DailyTaskRow,
  ProfileRow,
} from '../../../lib/supabase/database.types';
import type { BoardProject } from '../../projects/services/projectsService';
import { useToast } from '../../panel/ToastContext';
import { cellKey, useDailies } from '../hooks/useDailies';
import {
  MONTH_LABELS,
  defaultWeekIndex,
  weeksOfMonth,
  yearOptions,
} from '../weeks';
import { useToday } from '../hooks/useToday';
import { useDailyCounts } from '../hooks/useDailyCounts';
import { dayLabel, doneDay, groupOverdue, isMine, isOverdue, isReviewTime, reminderMissed, summarize } from '../timeline';
import type { SettleAction } from '../services/dailiesService';
import { DailyGrid } from './DailyGrid';
import { DailyOverdueTray } from './DailyOverdueTray';
import { DailyFormModal } from './DailyFormModal';
import '../diarias-timeline.css';

interface DiariasViewProps {
  /** Projetos do Kanban — alimentam o vínculo opcional do post-it. */
  projects: BoardProject[];
  /** Perfis do painel — alimentam o responsável do post-it. */
  profiles: ProfileRow[];
  currentUserId: string | null;
  openDaily?: { id: string; day: string };
}

type FormState =
  | { mode: 'closed' }
  | { mode: 'create'; day: string; rowKey: DailyRowKey }
  | { mode: 'edit'; task: DailyTaskRow };

export function DiariasView({ projects, profiles, currentUserId, openDaily }: DiariasViewProps) {
  const { toast } = useToast();
  const today = useToday();

  // Abre já no mês e na semana de hoje.
  const [initial] = useState(() => {
    const chosen = openDaily?.day ?? today;
    const year = Number(chosen.slice(0, 4));
    const month = Number(chosen.slice(5, 7));
    return { year, month, weekIndex: defaultWeekIndex(weeksOfMonth(year, month), chosen) };
  });

  const [year, setYear] = useState(initial.year);
  const [month, setMonth] = useState(initial.month);
  const [weekIndex, setWeekIndex] = useState(initial.weekIndex);
  const [form, setForm] = useState<FormState>({ mode: 'closed' });
  const [filter, setFilter] = useState<'mine' | 'all'>(openDaily ? 'all' : 'mine');
  const [highlightedTaskId, setHighlightedTaskId] = useState<string | null>(null);

  const weeks = useMemo(() => weeksOfMonth(year, month), [year, month]);
  // Meses têm de 4 a 6 semanas; o clamp evita índice órfão ao trocar de mês.
  const week = weeks[Math.min(weekIndex, weeks.length - 1)];

  const isCurrentWeek = Boolean(week && today >= week.start && today <= week.end);

  const { status, cells, taskById, overdue, carried, refresh, move, settle } = useDailies(
    week?.start ?? null,
    week?.end ?? null,
    true,
    isCurrentWeek,
  );
  const [pending, setPending] = useState(openDaily);
  useEffect(() => {
    if (!pending || status !== 'ready') return;
    const task = taskById.get(pending.id);
    setPending(undefined);
    if (task) setForm({ mode: 'edit', task });
    else toast('info', 'A diária mudou de data ou foi removida. Consulte o quadro.');
  }, [pending, status, taskById, toast]);
  const counts = useDailyCounts(weeks[0].start, weeks[weeks.length - 1].end);
  const belongs = useCallback(
    (task: Pick<DailyTaskRow, 'assignee_id' | 'assigned_to_team'>) => filter === 'all' || isMine(task, currentUserId),
    [filter, currentUserId],
  );
  const summaries = useMemo(() => {
    if (!counts) return null;
    const shown = counts.filter(belongs);
    return new Map(weeks.map((item) => [item.start, summarize(shown, item, today)]));
  }, [counts, belongs, weeks, today]);
  const visibleTaskIds = useMemo(() => new Set(
    [...taskById.values()]
      .filter(belongs)
      .map((task) => task.id),
  ), [taskById, belongs]);
  const visibleTasks = useMemo(
    () => [...taskById.values()].filter((task) => visibleTaskIds.has(task.id)), [taskById, visibleTaskIds]);
  const visibleCarried = useMemo(() => carried.filter(belongs), [carried, belongs]);
  const review = isCurrentWeek && isReviewTime(today);
  const overdueGroups = useMemo(() => groupOverdue([
    ...overdue.filter(belongs),
    ...(review ? visibleTasks.filter((task) => isOverdue(task, today) && !overdue.some((item) => item.id === task.id)) : []),
  ]), [overdue, belongs, review, visibleTasks, today]);

  const showHighlight = status === 'ready' && highlightedTaskId !== null
    && visibleTaskIds.has(highlightedTaskId);
  useEffect(() => {
    if (!showHighlight) return;
    const timeout = window.setTimeout(() => setHighlightedTaskId(null), 3000);
    return () => window.clearTimeout(timeout);
  }, [showHighlight, highlightedTaskId]);

  const projectNameById = useMemo(
    () => new Map(projects.map((p) => [p.id, p.name])),
    [projects],
  );

  const assigneeNameById = useMemo(
    () => new Map(profiles.map((p) => [p.id, p.name])),
    [profiles],
  );

  const projectNameOf = (task: DailyTaskRow) =>
    task.project_id ? projectNameById.get(task.project_id) ?? null : null;
  // Em "Minhas", repetir o próprio nome em cada cartão não informa nada.
  const assigneeNameOf = (task: DailyTaskRow) => {
    if (task.assigned_to_team) return 'Equipe';
    if (!task.assignee_id || (filter === 'mine' && task.assignee_id === currentUserId)) return null;
    return assigneeNameById.get(task.assignee_id) ?? null;
  };

  // Trocar mês/ano reposiciona na semana de hoje quando ela existe no período
  // escolhido; caso contrário, na primeira semana.
  const changeMonth = (nextMonth: number) => {
    setMonth(nextMonth);
    setWeekIndex(defaultWeekIndex(weeksOfMonth(year, nextMonth), today));
  };
  const changeYear = (nextYear: number) => {
    setYear(nextYear);
    setWeekIndex(defaultWeekIndex(weeksOfMonth(nextYear, month), today));
  };

  const goToDay = useCallback((day: string) => {
    const nextYear = Number(day.slice(0, 4));
    const nextMonth = Number(day.slice(5, 7));
    setYear(nextYear);
    setMonth(nextMonth);
    setWeekIndex(defaultWeekIndex(weeksOfMonth(nextYear, nextMonth), day));
  }, []);

  // Virou o dia com o painel aberto na semana de "hoje": acompanha.
  const lastToday = useRef(today);
  useEffect(() => {
    const before = lastToday.current;
    lastToday.current = today;
    if (before !== today && week && before >= week.start && before <= week.end) goToDay(today);
  }, [today, week, goToDay]);

  const warnMissedReminder = useCallback((task: DailyTaskRow, day: string) => {
    if (reminderMissed(task, day, today)) {
      toast('info', `O horário do aviso (${task.start_time?.slice(0, 5)}) já passou: o WhatsApp não avisa hoje. Ajuste o horário no post-it se precisar.`);
    }
  }, [today, toast]);

  const handleMove = useCallback(
    (id: string, toDay: string, toRow: DailyRowKey, toIndex: number) => {
      const task = taskById.get(id);
      void move(id, toDay, toRow, toIndex).then((result) => {
        if (!result.ok) {
          toast('error', result.message ?? 'Falha ao mover o post-it. Posição restaurada.');
        } else if (task && toRow === 'planejamento' && task.day !== toDay) {
          warnMissedReminder(task, toDay);
        }
      });
    },
    [move, taskById, toast, warnMissedReminder],
  );

  const handleSettle = useCallback(async (ids: string[], action: SettleAction): Promise<boolean> => {
    const task = taskById.get(ids[0]);
    const result = await settle(ids, action);
    if (!result.ok || !task) {
      toast('error', result.message ?? 'Falha ao atualizar o post-it.');
      return false;
    }
    if (action.action === 'done') {
      const day = doneDay(task, today);
      toast('success', ids.length > 1 ? `${ids.length} registradas como feitas, cada uma no seu dia.`
        : `Feita. Registrada em Feitas de ${day === today ? 'hoje' : dayLabel(day)}.`);
    } else if (action.action === 'reschedule') {
      toast('success', `Remarcada para ${action.day === today ? 'hoje' : dayLabel(action.day)}.`);
      warnMissedReminder(task, action.day);
    } else {
      toast('success', ids.length > 1 ? `${ids.length} post-its descartados.` : 'Post-it descartado.');
    }
    return true;
  }, [settle, taskById, today, toast, warnMissedReminder]);

  async function moveToDate(task: DailyTaskRow, toDay: string): Promise<boolean> {
    const result = await move(task.id, toDay, task.row_key);
    if (!result.ok) {
      toast('error', result.message ?? 'Falha ao mover o post-it. Posição restaurada.');
      return false;
    }
    const index = weeks.findIndex((item) => toDay >= item.start && toDay <= item.end);
    if (index >= 0) setWeekIndex(index);
    else goToDay(toDay);
    setHighlightedTaskId(task.id);
    toast('success', `Post-it movido para ${dayLabel(toDay)}.`);
    if (task.row_key === 'planejamento') warnMissedReminder(task, toDay);
    return true;
  }

  const handleOpen = useCallback(
    (taskId: string) => {
      const task = taskById.get(taskId);
      if (task) setForm({ mode: 'edit', task });
    },
    [taskById],
  );

  const handleReopen = useCallback((id: string) => {
    const task = taskById.get(id);
    if (task) handleMove(id, task.day, 'planejamento', cells.get(cellKey(task.day, 'planejamento'))?.length ?? 0);
  }, [taskById, cells, handleMove]);

  const handleAdd = useCallback((day: string, rowKey: DailyRowKey) => {
    setForm({ mode: 'create', day, rowKey });
  }, []);

  const controls = (
    <div className="diarias__controls">
      <select className="panel-select diarias__select" aria-label="Mês" value={month}
        onChange={(event) => changeMonth(Number(event.target.value))}>
        {MONTH_LABELS.map((label, index) => <option key={label} value={index + 1}>{label}</option>)}
      </select>
      <select className="panel-select diarias__select" aria-label="Ano" value={year}
        onChange={(event) => changeYear(Number(event.target.value))}>
        {[...new Set([...yearOptions(initial.year), year])].sort((a, b) => a - b).map((option) => (
          <option key={option} value={option}>{option}</option>
        ))}
      </select>
      {!isCurrentWeek && (
        <button type="button" className="panel-btn panel-btn--sm" onClick={() => goToDay(today)}>Hoje</button>
      )}
      <div className="diarias__filter" role="group" aria-label="Filtrar post-its por responsável">
        <button type="button" className="diarias__filter-button"
          aria-pressed={filter === 'mine'} onClick={() => setFilter('mine')}>Minhas</button>
        <button type="button" className="diarias__filter-button"
          aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Todos</button>
      </div>
    </div>
  );

  return (
    <section className="diarias">
      <DailyGrid
        controls={controls}
        weeks={weeks}
        activeWeekStart={week?.start}
        onSelectWeek={setWeekIndex}
        showDays={status === 'ready' && Boolean(week)}
        days={week?.days ?? []}
        year={year}
        month={month}
        today={today}
        cells={cells}
        taskById={taskById}
        carried={visibleCarried}
        summaries={summaries}
        projectNameOf={projectNameOf}
        assigneeNameOf={assigneeNameOf}
        visibleTaskIds={visibleTaskIds}
        highlightedTaskId={showHighlight ? highlightedTaskId : null}
        onMove={handleMove}
        onMoveToWeek={(task, monday) => { void moveToDate(task, monday); }}
        onOpen={handleOpen}
        onAdd={handleAdd}
        onDone={(id) => { void handleSettle([id], { action: 'done' }); }}
        onReopen={handleReopen}
        onFollow={(item) => {
          goToDay(item.day);
          setHighlightedTaskId(item.task_id);
        }}
      >
        {status === 'ready' && week && (
          <DailyOverdueTray groups={overdueGroups} today={today} weekStart={week.start} review={review} onOpen={handleOpen} onSettle={handleSettle}
            ownerName={(id) => {
              const task = taskById.get(id);
              if (task?.assigned_to_team) return 'Equipe';
              return task?.assignee_id ? assigneeNameById.get(task.assignee_id) ?? null : null;
            }} />
        )}
      </DailyGrid>

      {status === 'ready' && filter === 'mine' && taskById.size > 0 && visibleTaskIds.size === 0 && (
        <p className="panel-field__hint">Os outros post-its desta semana estão em Todos.</p>
      )}

      {status === 'loading' && (
        <p
          role="status"
          aria-live="polite"
          className="diarias__status"
          style={{ fontFamily: 'var(--panel-mono)', letterSpacing: '0.3em', fontSize: 11 }}
        >
          CARREGANDO A SEMANA…
        </p>
      )}

      {status === 'error' && (
        <div className="diarias__status" style={{ display: 'grid', gap: 12, justifyItems: 'center' }}>
          <p style={{ color: 'var(--panel-text-dim)', fontSize: 14.5 }}>
            Não foi possível carregar as diárias desta semana.
          </p>
          <button type="button" className="panel-btn" onClick={() => void refresh()}>
            <RefreshCw size={15} aria-hidden="true" />
            Tentar novamente
          </button>
        </div>
      )}

      {form.mode !== 'closed' && (
        <DailyFormModal
          task={form.mode === 'edit' ? form.task : null}
          day={form.mode === 'edit' ? form.task.day : form.day}
          rowKey={form.mode === 'edit' ? form.task.row_key : form.rowKey}
          projects={projects}
          profiles={profiles}
          currentUserId={currentUserId}
          onMoveToDate={form.mode === 'edit' ? async (day) => {
            if (await moveToDate(form.task, day)) setForm({ mode: 'closed' });
          } : undefined}
          onClose={() => setForm({ mode: 'closed' })}
          onSaved={() => void refresh()}
        />
      )}
    </section>
  );
}
