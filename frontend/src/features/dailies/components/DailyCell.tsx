import type { MutableRefObject } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Plus } from 'lucide-react';
import type { DailyRowKey, DailyTaskRow } from '../../../lib/supabase/database.types';
import { DAILY_ROW_LABELS, cellKey } from '../hooks/useDailies';
import { formatDayShort } from '../weeks';
import { isOverdue } from '../timeline';
import type { CarriedTask } from '../services/dailiesService';
import { DailyCarriedNote } from './DailyCarriedNote';
import { DailyPostIt } from './DailyPostIt';

interface DailyCellProps {
  day: string;
  rowKey: DailyRowKey;
  tasks: DailyTaskRow[];
  highlightedTaskId: string | null;
  /** Eram deste dia e seguiram para outra semana (só na linha Planejamento). */
  carried: CarriedTask[];
  today: string;
  lateLabel: string;
  projectNameById: Map<string, string>;
  assigneeNameById: Map<string, string>;
  isDropTarget: boolean;
  onOpen(taskId: string): void;
  onDone(taskId: string): void;
  onFollow(item: CarriedTask): void;
  onAdd(day: string, rowKey: DailyRowKey): void;
  dragGuard: MutableRefObject<boolean>;
}

/** Prefixo que distingue o droppable da célula do droppable de um post-it. */
export const CELL_DROPPABLE_PREFIX = 'cell:';

export function DailyCell({
  day,
  rowKey,
  tasks,
  highlightedTaskId,
  carried,
  today,
  lateLabel,
  projectNameById,
  assigneeNameById,
  isDropTarget,
  onOpen,
  onDone,
  onFollow,
  onAdd,
  dragGuard,
}: DailyCellProps) {
  const { setNodeRef } = useDroppable({
    id: `${CELL_DROPPABLE_PREFIX}${cellKey(day, rowKey)}`,
    data: { day, rowKey, isCell: true },
  });

  // Planejar num dia que já passou nasceria atrasado; registrar o feito, não.
  const canAdd = rowKey === 'execucao' || day >= today;

  return (
    <div
      ref={setNodeRef}
      className={`diarias__cell${isDropTarget ? ' diarias__cell--over' : ''}`}
      data-row={rowKey}
      aria-label={`${DAILY_ROW_LABELS[rowKey]} de ${formatDayShort(day)}: ${tasks.length} post-it${
        tasks.length === 1 ? '' : 's'
      }`}
    >
      <SortableContext items={tasks.map((t) => t.id)} strategy={verticalListSortingStrategy}>
        {tasks.map((task) => (
          <DailyPostIt
            key={task.id}
            task={task}
            projectName={task.project_id ? projectNameById.get(task.project_id) ?? null : null}
            assigneeName={task.assigned_to_team ? 'Equipe'
              : task.assignee_id ? assigneeNameById.get(task.assignee_id) ?? null : null}
            lateLabel={isOverdue(task, today) ? lateLabel : null}
            isHighlighted={task.id === highlightedTaskId}
            onOpen={onOpen}
            onDone={onDone}
            dragGuard={dragGuard}
          />
        ))}
      </SortableContext>
      {carried.map((item) => <DailyCarriedNote key={item.task_id} item={item} onFollow={onFollow} />)}

      {canAdd && <button
        type="button"
        className="diarias__add"
        onClick={() => onAdd(day, rowKey)}
        aria-label={`Adicionar post-it em ${DAILY_ROW_LABELS[rowKey]} de ${formatDayShort(day)}`}
      >
        <Plus size={14} aria-hidden="true" />
      </button>}
    </div>
  );
}
