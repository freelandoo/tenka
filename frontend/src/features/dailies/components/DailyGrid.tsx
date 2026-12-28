import { useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCorners,
  pointerWithin,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from '@dnd-kit/sortable';
import type { DailyRowKey, DailyTaskRow } from '../../../lib/supabase/database.types';
import { DAILY_ROW_LABELS, cellKey } from '../hooks/useDailies';
import { WEEKDAY_LABELS, formatDayShort, isInMonth, type DailyWeek } from '../weeks';
import { CELL_DROPPABLE_PREFIX, DailyDay } from './DailyDay';
import { DailyCardOverlay } from './DailyCard';
import { DailyWeekTabs, WEEK_DROP_PREFIX } from './DailyWeekTabs';
import { dayWidth, isOverdue, weekPhase, type WeekPhase, type WeekSummary } from '../timeline';
import type { CarriedTask } from '../services/dailiesService';
import { useReducedMotion } from '../../../hooks/useReducedMotion';

interface DailyGridProps {
  /** Mês, ano e filtro: dividem a faixa com as abas de semana. */
  controls: ReactNode;
  weeks: DailyWeek[];
  activeWeekStart: string | undefined;
  onSelectWeek(index: number): void;
  summaries: Map<string, WeekSummary> | null;
  /** Situação da semana e pendentes: ficam aqui porque os pendentes são arrastáveis. */
  children?: ReactNode;
  showDays: boolean;
  /** Os 7 dias da semana exibida, de segunda a domingo. */
  days: string[];
  /** Mês/ano em foco — dias fora dele aparecem esmaecidos. */
  year: number;
  month: number;
  today: string;
  cells: Map<string, DailyTaskRow[]>;
  visibleTaskIds: Set<string>;
  highlightedTaskId: string | null;
  taskById: Map<string, DailyTaskRow>;
  carried: CarriedTask[];
  projectNameOf(task: DailyTaskRow): string | null;
  assigneeNameOf(task: DailyTaskRow): string | null;
  onMove(id: string, toDay: string, toRow: DailyRowKey, toIndex: number): void;
  onMoveToWeek(task: DailyTaskRow, monday: string): void;
  onOpen(taskId: string): void;
  onDone(taskId: string): void;
  onReopen(taskId: string): void;
  onFollow(item: CarriedTask): void;
  onAdd(day: string, rowKey: DailyRowKey): void;
}

const LATE_LABEL: Record<WeekPhase, string> = { past: 'Não feita', current: 'Atrasada', future: 'Atrasada' };
const collisionDetection: CollisionDetection = (args) =>
  args.pointerCoordinates ? pointerWithin(args) : closestCorners(args);

interface CellTarget {
  day: string;
  rowKey: DailyRowKey;
}

function cellOf(id: string, taskById: Map<string, DailyTaskRow>): CellTarget | null {
  if (id.startsWith(CELL_DROPPABLE_PREFIX)) {
    const [day, rowKey] = id.slice(CELL_DROPPABLE_PREFIX.length).split('|');
    return { day, rowKey: rowKey as DailyRowKey };
  }
  const task = taskById.get(id);
  return task ? { day: task.day, rowKey: task.row_key } : null;
}

export function DailyGrid({
  controls,
  weeks,
  activeWeekStart,
  onSelectWeek,
  summaries,
  children,
  showDays,
  days,
  year,
  month,
  today,
  cells,
  visibleTaskIds,
  highlightedTaskId,
  taskById,
  carried,
  projectNameOf,
  assigneeNameOf,
  onMove,
  onMoveToWeek,
  onOpen,
  onDone,
  onReopen,
  onFollow,
  onAdd,
}: DailyGridProps) {
  const [activeTask, setActiveTask] = useState<DailyTaskRow | null>(null);
  const [overCell, setOverCell] = useState<string | null>(null);
  const dragGuard = useRef(false);
  const reducedMotion = useReducedMotion();
  const phase: WeekPhase = days.length ? weekPhase({ start: days[0], end: days[6] }, today) : 'current';

  const shown = (day: string, rowKey: DailyRowKey) =>
    cells.get(cellKey(day, rowKey))?.filter((task) => visibleTaskIds.has(task.id)) ?? [];
  const openOf = (day: string) => shown(day, 'planejamento');
  const doneOf = (day: string) => shown(day, 'execucao');
  const columns = days.map((day, index) => dayWidth({
    isToday: day === today,
    isWeekend: index > 4,
    isEmpty: !openOf(day).length && !doneOf(day).length && !carried.some((item) => item.from_day === day),
  })).join(' ');

  const sensors = useSensors(
    // MouseSensor (e não PointerSensor): no touch, o PointerSensor captura o
    // gesto antes do TouchSensor e o navegador transforma o movimento em
    // scroll, cancelando o drag.
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 10 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const taskTitle = (id: string | number | undefined) =>
    (id && taskById.get(String(id))?.title) || 'post-it';

  const announcements = useMemo(
    () => ({
      onDragStart({ active }: { active: { id: string | number } }) {
        return `Post-it ${taskTitle(active.id)} selecionado para mover.`;
      },
      onDragOver({
        active,
        over,
      }: {
        active: { id: string | number };
        over: { id: string | number } | null;
      }) {
        if (!over) return undefined;
        const overId = String(over.id);
        if (overId.startsWith(WEEK_DROP_PREFIX)) {
          return `${taskTitle(active.id)} sobre a semana de ${formatDayShort(overId.slice(WEEK_DROP_PREFIX.length))}.`;
        }
        const target = cellOf(overId, taskById);
        return target
          ? `${taskTitle(active.id)} sobre ${DAILY_ROW_LABELS[target.rowKey]} de ${formatDayShort(
              target.day,
            )}.`
          : undefined;
      },
      onDragEnd({
        active,
        over,
      }: {
        active: { id: string | number };
        over: { id: string | number } | null;
      }) {
        if (!over) return `Movimento de ${taskTitle(active.id)} cancelado.`;
        const target = cellOf(String(over.id), taskById);
        return target
          ? `${taskTitle(active.id)} solto em ${DAILY_ROW_LABELS[target.rowKey]} de ${formatDayShort(
              target.day,
            )}.`
          : `${taskTitle(active.id)} solto.`;
      },
      onDragCancel({ active }: { active: { id: string | number } }) {
        return `Movimento de ${taskTitle(active.id)} cancelado.`;
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [taskById],
  );

  const handleDragStart = ({ active }: DragStartEvent) => {
    setActiveTask(taskById.get(String(active.id)) ?? null);
  };

  const handleDragOver = ({ over }: DragOverEvent) => {
    if (!over) {
      setOverCell(null);
      return;
    }
    const target = cellOf(String(over.id), taskById);
    setOverCell(target ? cellKey(target.day, target.rowKey) : null);
  };

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    setActiveTask(null);
    setOverCell(null);
    // Suprime o click fantasma disparado após soltar o post-it.
    dragGuard.current = true;
    window.setTimeout(() => {
      dragGuard.current = false;
    }, 150);

    if (!over) return;
    const activeId = String(active.id);
    const task = taskById.get(activeId);
    if (!task) return;

    const overId = String(over.id);
    if (overId.startsWith(WEEK_DROP_PREFIX)) {
      onMoveToWeek(task, overId.slice(WEEK_DROP_PREFIX.length));
      return;
    }
    const target = cellOf(overId, taskById);
    if (!target) return;

    const targetList = cells.get(cellKey(target.day, target.rowKey)) ?? [];

    let targetIndex: number;
    if (overId.startsWith(CELL_DROPPABLE_PREFIX)) {
      // Solto na área da célula (inclusive vazia): vai para o fim.
      targetIndex = targetList.filter((t) => t.id !== activeId).length;
    } else {
      targetIndex = targetList.findIndex((t) => t.id === overId);
      if (targetIndex < 0) return;
    }

    if (task.day === target.day && task.row_key === target.rowKey) {
      const currentIndex = targetList.findIndex((t) => t.id === activeId);
      if (currentIndex === targetIndex) return;
    }

    onMove(activeId, target.day, target.rowKey, targetIndex);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={collisionDetection}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            'Para mover um post-it: pressione espaço para levantar, use as setas para ' +
            'reposicionar entre os dias e entre A fazer e Feitas, e ' +
            'espaço novamente para soltar. Esc cancela.',
        },
      }}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setActiveTask(null);
        setOverCell(null);
      }}
    >
      <div className="diarias__bar">
        <DailyWeekTabs weeks={weeks} today={today} summaries={summaries}
          activeWeekStart={activeWeekStart} onSelect={onSelectWeek} dragGuard={dragGuard} />
        {controls}
      </div>
      {children}
      {showDays && <div className="diarias__board">
        <div className="diarias__grid" data-phase={phase} style={{ '--daily-columns': columns } as CSSProperties}>
          {days.map((day, index) => (
            <DailyDay key={day} day={day} weekday={WEEKDAY_LABELS[index]} outside={!isInMonth(day, year, month)}
              open={openOf(day)} done={doneOf(day)}
              carried={carried.filter((item) => item.from_day === day)}
              today={today} past={phase === 'past'} lateLabel={LATE_LABEL[phase]}
              highlightedTaskId={highlightedTaskId}
              projectNameOf={projectNameOf} assigneeNameOf={assigneeNameOf}
              dragging={activeTask !== null} overCell={overCell}
              onOpen={onOpen} onDone={onDone} onReopen={onReopen} onFollow={onFollow} onAdd={onAdd}
              dragGuard={dragGuard} />
          ))}
        </div>
      </div>}

      <DragOverlay dropAnimation={reducedMotion ? null : undefined}>
        {activeTask ? (
          <DailyCardOverlay task={activeTask} projectName={projectNameOf(activeTask)}
            assigneeName={assigneeNameOf(activeTask)}
            lateLabel={isOverdue(activeTask, today) ? LATE_LABEL[phase] : null} />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}
