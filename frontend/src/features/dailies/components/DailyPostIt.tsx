import type { CSSProperties, MutableRefObject } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Bell, Check, Repeat } from 'lucide-react';
import type { DailyTaskRow } from '../../../lib/supabase/database.types';
import { postItPhysicality } from '../../projects/colors';

interface DailyPostItProps {
  task: DailyTaskRow;
  /** Nome do projeto vinculado, quando houver e o usuário puder vê-lo. */
  projectName: string | null;
  /** Nome de quem vai executar; null quando o perfil foi removido. */
  assigneeName: string | null;
  /** Dia já passou e continua em Planejamento: "Atrasada" ou "Não feita". */
  lateLabel?: string | null;
  isHighlighted?: boolean;
  onOpen(taskId: string): void;
  onDone?(taskId: string): void;
  /** true logo após um drag — suprime o click fantasma que o segue. */
  dragGuard?: MutableRefObject<boolean>;
}

/**
 * Post-it da diária. Menor que o do Kanban e sem botão de observações: a
 * frente mostra o que será feito e, se houver, o projeto de origem.
 */
export function DailyPostIt({
  task,
  projectName,
  assigneeName,
  lateLabel = null,
  isHighlighted = false,
  onOpen,
  onDone,
  dragGuard,
}: DailyPostItProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: task.id,
    data: { day: task.day, rowKey: task.row_key },
  });

  const phys = postItPhysicality(task.id);
  const style: CSSProperties = {
    '--postit-tilt': `${phys.tilt}deg`,
    '--postit-shift': `${phys.shift}px`,
    transform: transform
      ? `${CSS.Transform.toString(transform)} rotate(var(--postit-tilt))`
      : undefined,
    transition,
  } as CSSProperties;

  const handleOpen = () => {
    if (dragGuard?.current) return;
    onOpen(task.id);
  };

  // O sensor de teclado do dnd-kit usa Espaço para levantar o post-it; Enter
  // fica reservado para abrir a edição.
  const sortableKeyDown = listeners?.onKeyDown as
    | ((event: React.KeyboardEvent) => void)
    | undefined;

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={style}
      data-postit-color={task.color_key}
      data-task-id={task.id}
      data-rescheduled={isHighlighted || undefined}
      className={`postit postit--daily${lateLabel ? ' postit--overdue' : ''}${
        isDragging ? ' postit--dragging' : ''
      }`}
      aria-label={`${task.title}.${task.start_time ? ` Às ${task.start_time.slice(0, 5)}.` : ''}${
        task.series_id ? ' Repete.' : ''}${lateLabel ? ` ${lateLabel}.` : ''} Responsável: ${
        assigneeName ?? 'não definido'
      }. Enter abre a edição; Espaço inicia o arraste.`}
      aria-roledescription="post-it arrastável"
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
      <DailyPostItFlags task={task} lateLabel={lateLabel} />
      <DailyPostItWhen task={task} />
      <span className="postit__name">{task.title}</span>
      <DailyPostItMeta projectName={projectName} assigneeName={assigneeName} />
      {task.row_key === 'execucao'
        ? <span className="postit__check" aria-hidden="true"><Check size={13} /></span>
        : onDone && (
          <button type="button" className="postit__check" title="Marcar como feita"
            aria-label={`Marcar ${task.title} como feita`}
            // O arraste escuta mouse e toque separadamente; o botão não pode iniciá-lo.
            onMouseDown={(event) => event.stopPropagation()}
            onTouchStart={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              if (!dragGuard?.current) onDone(task.id);
            }}>
            <Check size={13} aria-hidden="true" />
          </button>
        )}
    </div>
  );
}

/** Situação em texto, não só em cor: atraso e quantas vezes já foi adiada. */
function DailyPostItFlags({ task, lateLabel }: { task: DailyTaskRow; lateLabel: string | null }) {
  const carries = task.row_key === 'planejamento' ? task.carry_count ?? 0 : 0;
  if (!lateLabel && !carries) return null;
  return (
    <span className="postit__flags">
      {lateLabel && <span className="postit__late">{lateLabel}</span>}
      {carries > 0 && <span>Adiada {carries}×</span>}
    </span>
  );
}

/** Horário e marca de repetição, acima do título; some quando não há nenhum. */
function DailyPostItWhen({ task }: { task: DailyTaskRow }) {
  const time = task.start_time?.slice(0, 5) ?? null;
  const alerts = time !== null && task.reminder_offsets?.length > 0;
  if (!time && !task.series_id) return null;
  return (
    <span className="postit__when">
      {time && <span>{time}</span>}
      {task.series_id && <Repeat size={10} aria-label="Repete" />}
      {alerts && <Bell size={10} aria-label="Com aviso" />}
    </span>
  );
}

/**
 * Rodapé do post-it: responsável sempre à frente do projeto, porque a
 * pergunta do mural é "quem faz" — o projeto é contexto.
 */
function DailyPostItMeta({
  projectName,
  assigneeName,
}: {
  projectName: string | null;
  assigneeName: string | null;
}) {
  if (!projectName && !assigneeName) return null;
  return (
    <span className="postit__meta">
      {assigneeName && <span className="postit__assignee">{assigneeName}</span>}
      {projectName && <span className="postit__company">{projectName}</span>}
    </span>
  );
}

/** Cópia visual usada no DragOverlay. */
export function DailyPostItOverlay({
  task,
  projectName,
  assigneeName,
  lateLabel = null,
}: {
  task: DailyTaskRow;
  projectName: string | null;
  assigneeName: string | null;
  lateLabel?: string | null;
}) {
  const phys = postItPhysicality(task.id);
  return (
    <div
      data-postit-color={task.color_key}
      className={`postit postit--daily postit--overlay${lateLabel ? ' postit--overdue' : ''}`}
      style={{ '--postit-tilt': `${phys.tilt}deg` } as CSSProperties}
    >
      <DailyPostItFlags task={task} lateLabel={lateLabel} />
      <DailyPostItWhen task={task} />
      <span className="postit__name">{task.title}</span>
      <DailyPostItMeta projectName={projectName} assigneeName={assigneeName} />
    </div>
  );
}
