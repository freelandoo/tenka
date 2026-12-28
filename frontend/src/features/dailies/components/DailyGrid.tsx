import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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
import { DAILY_ROWS, DAILY_ROW_LABELS, cellKey } from '../hooks/useDailies';
import { WEEKDAY_LABELS, formatDayShort, isInMonth, type DailyWeek } from '../weeks';
import { CELL_DROPPABLE_PREFIX, DailyCell } from './DailyCell';
import { DailyPostItOverlay } from './DailyPostIt';
import { DailyWeekTabs, WEEK_DROP_PREFIX } from './DailyWeekTabs';
import { isOverdue, weekPhase, type WeekPhase, type WeekSummary } from '../timeline';
import type { CarriedTask } from '../services/dailiesService';
import { useReducedMotion } from '../../../hooks/useReducedMotion';

interface DailyGridProps {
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
  projectNameById: Map<string, string>;
  assigneeNameById: Map<string, string>;
  onMove(id: string, toDay: string, toRow: DailyRowKey, toIndex: number): void;
  onMoveToWeek(task: DailyTaskRow, monday: string): void;
  onOpen(taskId: string): void;
  onDone(taskId: string): void;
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
  projectNameById,
  assigneeNameById,
  onMove,
  onMoveToWeek,
  onOpen,
  onDone,
  onFollow,
  onAdd,
}: DailyGridProps) {
  const [activeTask, setActiveTask] = useState<DailyTaskRow | null>(null);
  const [overCell, setOverCell] = useState<string | null>(null);
  const dragGuard = useRef(false);
  const reducedMotion = useReducedMotion();
  const scroller = useRef<HTMLDivElement>(null);
  const todayHead = useRef<HTMLDivElement>(null);
  const phase: WeekPhase = days.length ? weekPhase({ start: days[0], end: days[6] }, today) : 'current';

  // Em tela estreita a grade rola: abre com o dia de hoje à vista, não na segunda.
  useEffect(() => {
    if (!showDays || !scroller.current || !todayHead.current) return;
    const box = scroller.current;
    const head = todayHead.current;
    box.scrollLeft = head.offsetLeft - box.offsetLeft - (box.clientWidth - head.offsetWidth) / 2;
  }, [showDays, activeWeekStart]);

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
            'reposicionar entre os dias e entre as linhas Planejamento e Execução, e ' +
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
      <DailyWeekTabs weeks={weeks} today={today} summaries={summaries}
        activeWeekStart={activeWeekStart} onSelect={onSelectWeek} dragGuard={dragGuard} />
      {children}
      {showDays && <div ref={scroller} className="diarias__scroll">
        <div className="diarias__grid" data-phase={phase}>
          {/* Cabeçalho: canto vazio + os 7 dias */}
          <div className="diarias__corner" aria-hidden="true" />
          {days.map((day, index) => (
            <div
              key={`head-${day}`}
              ref={day === today ? todayHead : undefined}
              data-past={day < today || undefined}
              className={`diarias__dayhead${
                day === today ? ' diarias__dayhead--today' : ''
              }${isInMonth(day, year, month) ? '' : ' diarias__dayhead--outside'}`}
            >
              <span className="diarias__dayname">{WEEKDAY_LABELS[index]}</span>
              <span className="diarias__daydate">{day === today ? 'Hoje · ' : ''}{formatDayShort(day)}</span>
            </div>
          ))}

          {DAILY_ROWS.map((rowKey) => (
            <Row
              key={rowKey}
              rowKey={rowKey}
              days={days}
              today={today}
              cells={cells}
              visibleTaskIds={visibleTaskIds}
              highlightedTaskId={highlightedTaskId}
              carried={carried}
              lateLabel={LATE_LABEL[phase]}
              projectNameById={projectNameById}
              assigneeNameById={assigneeNameById}
              overCell={overCell}
              dragging={activeTask !== null}
              onOpen={onOpen}
              onDone={onDone}
              onFollow={onFollow}
              onAdd={onAdd}
              dragGuard={dragGuard}
            />
          ))}
        </div>
      </div>}

      <DragOverlay dropAnimation={reducedMotion ? null : undefined}>
        {activeTask ? (
          <DailyPostItOverlay
            task={activeTask}
            projectName={
              activeTask.project_id ? projectNameById.get(activeTask.project_id) ?? null : null
            }
            assigneeName={
              activeTask.assigned_to_team ? 'Equipe'
                : activeTask.assignee_id ? assigneeNameById.get(activeTask.assignee_id) ?? null : null
            }
            lateLabel={isOverdue(activeTask, today) ? LATE_LABEL[phase] : null}
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

interface RowProps {
  rowKey: DailyRowKey;
  days: string[];
  today: string;
  cells: Map<string, DailyTaskRow[]>;
  visibleTaskIds: Set<string>;
  highlightedTaskId: string | null;
  carried: CarriedTask[];
  lateLabel: string;
  projectNameById: Map<string, string>;
  assigneeNameById: Map<string, string>;
  overCell: string | null;
  dragging: boolean;
  onOpen(taskId: string): void;
  onDone(taskId: string): void;
  onFollow(item: CarriedTask): void;
  onAdd(day: string, rowKey: DailyRowKey): void;
  dragGuard: React.MutableRefObject<boolean>;
}

function Row({
  rowKey,
  days,
  today,
  cells,
  visibleTaskIds,
  highlightedTaskId,
  carried,
  lateLabel,
  projectNameById,
  assigneeNameById,
  overCell,
  dragging,
  onOpen,
  onDone,
  onFollow,
  onAdd,
  dragGuard,
}: RowProps) {
  return (
    <>
      <div className="diarias__rowlabel" data-row={rowKey}>
        <span>{DAILY_ROW_LABELS[rowKey]}</span>
        <small>{rowKey === 'execucao' ? 'feito' : 'a fazer'}</small>
      </div>
      {days.map((day) => {
        const key = cellKey(day, rowKey);
        return (
          <div
            key={key}
            className={`diarias__cellwrap${day === today ? ' diarias__cellwrap--today' : ''}`}
          >
            <DailyCell
              day={day}
              rowKey={rowKey}
              tasks={cells.get(key)?.filter((task) => visibleTaskIds.has(task.id)) ?? []}
              highlightedTaskId={highlightedTaskId}
              carried={rowKey === 'planejamento' ? carried.filter((item) => item.from_day === day) : []}
              today={today}
              lateLabel={lateLabel}
              projectNameById={projectNameById}
              assigneeNameById={assigneeNameById}
              isDropTarget={dragging && overCell === key}
              onOpen={onOpen}
              onDone={onDone}
              onFollow={onFollow}
              onAdd={onAdd}
              dragGuard={dragGuard}
            />
          </div>
        );
      })}
    </>
  );
}
