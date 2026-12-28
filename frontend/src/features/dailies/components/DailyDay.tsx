import { useState, type MutableRefObject, type Ref } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { Check, ChevronDown, Plus } from 'lucide-react';
import type { DailyRowKey, DailyTaskRow } from '../../../lib/supabase/database.types';
import { cellKey } from '../hooks/useDailies';
import { formatDayShort } from '../weeks';
import { isOverdue, plural } from '../timeline';
import type { CarriedTask } from '../services/dailiesService';
import { DailyCarriedNote } from './DailyCarriedNote';
import { DailyCard } from './DailyCard';

/** Prefixo que distingue o droppable da célula do droppable de um post-it. */
export const CELL_DROPPABLE_PREFIX = 'cell:';

/** O que todos os dias da semana recebem igual. */
export interface DailyDayShared {
  today: string;
  /** Semana encerrada: as feitas já abrem, porque ali são o registro. */
  past: boolean;
  lateLabel: string;
  highlightedTaskId: string | null;
  projectNameOf(task: DailyTaskRow): string | null;
  assigneeNameOf(task: DailyTaskRow): string | null;
  dragging: boolean;
  overCell: string | null;
  onOpen(taskId: string): void;
  onDone(taskId: string): void;
  onReopen(taskId: string): void;
  onFollow(item: CarriedTask): void;
  onAdd(day: string, rowKey: DailyRowKey): void;
  dragGuard: MutableRefObject<boolean>;
}

interface DailyDayProps extends DailyDayShared {
  day: string;
  weekday: string;
  outside: boolean;
  open: DailyTaskRow[];
  done: DailyTaskRow[];
  /** Eram deste dia e seguiram para outra semana. */
  carried: CarriedTask[];
}

/** Um dia: o que falta fazer em cima, as feitas recolhidas embaixo. */
export function DailyDay({ day, weekday, outside, open, done, carried, ...shared }: DailyDayProps) {
  const { today, past, highlightedTaskId, dragging, overCell, onAdd, onFollow } = shared;
  const [doneOpen, setDoneOpen] = useState(past);
  if (!doneOpen && done.some((task) => task.id === highlightedTaskId)) setDoneOpen(true);

  const openKey = cellKey(day, 'planejamento');
  const doneKey = cellKey(day, 'execucao');
  const openDrop = useDroppable({ id: CELL_DROPPABLE_PREFIX + openKey });
  const doneDrop = useDroppable({ id: CELL_DROPPABLE_PREFIX + doneKey });

  // Planejar num dia que já passou nasceria atrasado; ali só se registra o feito.
  const addTo: DailyRowKey = day < today ? 'execucao' : 'planejamento';
  const label = `${weekday} ${formatDayShort(day)}`;

  const cards = (tasks: DailyTaskRow[]) => (
    <SortableContext items={tasks.map((task) => task.id)} strategy={verticalListSortingStrategy}>
      {tasks.map((task) => (
        <DailyCard key={task.id} task={task}
          projectName={shared.projectNameOf(task)} assigneeName={shared.assigneeNameOf(task)}
          lateLabel={isOverdue(task, today) ? shared.lateLabel : null}
          isHighlighted={task.id === highlightedTaskId}
          onOpen={shared.onOpen} onDone={shared.onDone} onReopen={shared.onReopen} dragGuard={shared.dragGuard} />
      ))}
    </SortableContext>
  );

  return (
    <section className="daily-day" data-today={day === today || undefined} data-past={day < today || undefined}
      data-outside={outside || undefined} aria-label={label}>
      <header className="daily-day__head">
        <h3><span>{weekday}</span> {formatDayShort(day)}</h3>
        {day === today && <span className="daily-day__today">Hoje</span>}
        <button type="button" className="daily-day__add" onClick={() => onAdd(day, addTo)}
          title={addTo === 'execucao' ? 'Registrar algo feito' : 'Adicionar tarefa'}
          aria-label={`${addTo === 'execucao' ? 'Registrar algo feito' : 'Adicionar tarefa'} em ${label}`}>
          <Plus size={15} aria-hidden="true" />
        </button>
      </header>

      <div ref={openDrop.setNodeRef as Ref<HTMLDivElement>} className="daily-day__open"
        data-over={(dragging && overCell === openKey) || undefined}>
        {cards(open)}
        {carried.map((item) => <DailyCarriedNote key={item.task_id} item={item} onFollow={onFollow} />)}
      </div>

      {/* Sempre montado: é o alvo de "soltar para concluir" e não pode mudar o layout no meio do arraste. */}
      <div ref={doneDrop.setNodeRef as Ref<HTMLDivElement>} className="daily-day__done"
        data-dragging={dragging || undefined} data-over={(dragging && overCell === doneKey) || undefined}>
        {done.length > 0 ? (
          <button type="button" className="daily-day__done-toggle" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}>
            <Check size={13} aria-hidden="true" />
            {plural(done.length, 'feita', 'feitas')}
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        ) : dragging && <span className="daily-day__done-hint"><Check size={13} aria-hidden="true" />Feita</span>}
        {doneOpen && cards(done)}
      </div>
    </section>
  );
}
