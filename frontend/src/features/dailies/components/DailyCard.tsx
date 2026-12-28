import type { CSSProperties, KeyboardEvent, MutableRefObject } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Bell, Check, Repeat } from 'lucide-react';
import type { DailyTaskRow } from '../../../lib/supabase/database.types';

/** Uma vez adiada é rotina; a partir daqui vira informação. */
const SHOW_CARRIES_FROM = 2;

interface CardContent {
  task: DailyTaskRow;
  /** Nome do projeto vinculado, quando houver e o usuário puder vê-lo. */
  projectName: string | null;
  /** null também quando seria redundante (filtro "Minhas"). */
  assigneeName: string | null;
  /** Dia já passou e continua em aberto: "Atrasada" ou "Não feita". */
  lateLabel: string | null;
}

interface DailyCardProps extends CardContent {
  isHighlighted: boolean;
  onOpen(taskId: string): void;
  onDone(taskId: string): void;
  onReopen(taskId: string): void;
  /** true logo após um drag — suprime o click fantasma que o segue. */
  dragGuard: MutableRefObject<boolean>;
}

/** Tarefa da diária em cartão compacto: marcar, título e uma linha de contexto. */
export function DailyCard({ isHighlighted, onOpen, onDone, onReopen, dragGuard, ...content }: DailyCardProps) {
  const { task, assigneeName, lateLabel } = content;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: task.id });
  const done = task.row_key === 'execucao';
  const style: CSSProperties = { transform: CSS.Transform.toString(transform), transition };

  const handleOpen = () => {
    if (!dragGuard.current) onOpen(task.id);
  };
  // O sensor de teclado do dnd-kit usa Espaço para levantar o cartão; Enter
  // fica reservado para abrir a edição.
  const sortableKeyDown = listeners?.onKeyDown as ((event: KeyboardEvent) => void) | undefined;

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={style}
      className="daily-card"
      data-postit-color={task.color_key}
      data-task-id={task.id}
      data-done={done || undefined}
      data-late={lateLabel ? true : undefined}
      data-dragging={isDragging || undefined}
      data-highlighted={isHighlighted || undefined}
      title={task.title}
      aria-label={`${task.title}.${task.start_time ? ` Às ${task.start_time.slice(0, 5)}.` : ''}${
        task.series_id ? ' Repete.' : ''}${lateLabel ? ` ${lateLabel}.` : ''}${
        assigneeName ? ` Responsável: ${assigneeName}.` : ''} Enter abre a edição; Espaço inicia o arraste.`}
      aria-roledescription="tarefa arrastável"
      onClick={handleOpen}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          handleOpen();
          return;
        }
        sortableKeyDown?.(event);
      }}
    >
      <button type="button" className="daily-card__check" title={done ? 'Reabrir' : 'Marcar como feita'}
        aria-label={done ? `Reabrir ${task.title}` : `Marcar ${task.title} como feita`}
        // O arraste escuta mouse e toque separadamente; o botão não pode iniciá-lo.
        onMouseDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          if (!dragGuard.current) (done ? onReopen : onDone)(task.id);
        }}>
        <Check size={12} aria-hidden="true" />
      </button>
      <CardBody {...content} />
    </div>
  );
}

function CardBody({ task, projectName, assigneeName, lateLabel }: CardContent) {
  const time = task.start_time?.slice(0, 5) ?? null;
  const alerts = task.reminder_offsets?.length > 0;
  const carries = task.row_key === 'planejamento' ? task.carry_count ?? 0 : 0;
  const showCarries = carries >= SHOW_CARRIES_FROM;
  return (
    <span className="daily-card__body">
      <span className="daily-card__title">
        {task.title}
        {task.series_id && <Repeat size={11} aria-label="Repete" />}
      </span>
      {(lateLabel || time || showCarries || assigneeName || projectName) && (
        <span className="daily-card__meta">
          {lateLabel && <span className="daily-card__late">{lateLabel}</span>}
          {time && (
            <span className="daily-card__when">
              {time}
              {alerts && <Bell size={11} aria-label="Com aviso" />}
            </span>
          )}
          {showCarries && <span>Adiada {carries}×</span>}
          {assigneeName && <span>{assigneeName}</span>}
          {projectName && <span>{projectName}</span>}
        </span>
      )}
    </span>
  );
}

/** Cópia visual usada no DragOverlay. */
export function DailyCardOverlay(content: CardContent) {
  return (
    <div className="daily-card daily-card--overlay" data-postit-color={content.task.color_key}>
      <span className="daily-card__check" aria-hidden="true" />
      <CardBody {...content} />
    </div>
  );
}
