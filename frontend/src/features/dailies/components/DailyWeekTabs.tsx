import { useEffect, useRef, type MutableRefObject } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { Check } from 'lucide-react';
import type { DailyWeek } from '../weeks';
import { plural, weekPhase, type WeekPhase, type WeekSummary } from '../timeline';

export const WEEK_DROP_PREFIX = 'week:';

const PHASE_LABEL: Record<WeekPhase, string> = { past: 'passada', current: 'atual', future: 'futura' };

/** Só o que pede atenção: semana passada em dia e semana futura vazia não dizem nada. */
function statusText(phase: WeekPhase, sum: WeekSummary): string | null {
  if (phase === 'past') return sum.open ? plural(sum.open, 'não feita', 'não feitas') : null;
  if (!sum.total) return null;
  return phase === 'future' && !sum.done ? `${sum.total} no plano` : `${sum.done}/${sum.total} feitas`;
}

function DailyWeekTab({ week, today, summary, selected, onSelect }: {
  week: DailyWeek;
  today: string;
  summary: WeekSummary | null;
  selected: boolean;
  onSelect(): void;
}) {
  const { setNodeRef, isOver } = useDroppable({ id: WEEK_DROP_PREFIX + week.start });
  const phase = weekPhase(week, today);
  const text = summary && statusText(phase, summary);
  const done = phase === 'past' && summary !== null && summary.total > 0 && !summary.open;
  return (
    <button ref={setNodeRef} type="button" role="tab" aria-selected={selected} data-phase={phase}
      aria-label={`Semana ${week.index}, ${PHASE_LABEL[phase]}, ${week.label}${text ? `, ${text}` : ''}${done ? ', tudo feito' : ''}`}
      className={`diarias__week${isOver ? ' diarias__week--over' : ''}`} onClick={onSelect}
    >
      <span className="diarias__week-top">
        <span className="diarias__week-index">S{week.index}</span>
        <span className="diarias__week-range">{week.label}</span>
        {done && <Check size={12} aria-hidden="true" />}
      </span>
      {(phase === 'current' || text) && (
        <span className="diarias__week-status" data-late={(phase !== 'future' && (summary?.late ?? 0) > 0) || undefined}>
          {phase === 'current' && <span className="diarias__week-phase">Atual</span>}
          {text}
        </span>
      )}
    </button>
  );
}

export function DailyWeekTabs({ weeks, today, summaries, activeWeekStart, onSelect, dragGuard }: {
  weeks: DailyWeek[];
  today: string;
  /** Resumo por `week.start`; null enquanto a contagem não chegou. */
  summaries: Map<string, WeekSummary> | null;
  activeWeekStart: string | undefined;
  onSelect(index: number): void;
  dragGuard: MutableRefObject<boolean>;
}) {
  const list = useRef<HTMLDivElement>(null);
  // Em tela estreita as abas rolam: a semana aberta fica sempre à vista.
  useEffect(() => {
    const box = list.current;
    const tab = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !tab) return;
    const center = () => {
      const active = tab.getBoundingClientRect();
      box.scrollLeft += active.left - box.getBoundingClientRect().left - (box.clientWidth - active.width) / 2;
    };
    center();
    const observer = new ResizeObserver(center);
    observer.observe(box);
    observer.observe(tab);
    return () => observer.disconnect();
  }, [activeWeekStart]);

  return (
    <div ref={list} className="diarias__weeks" role="tablist" aria-label="Semanas do mês">
      {weeks.map((week, index) => (
        <DailyWeekTab key={week.start} week={week} today={today}
          summary={summaries?.get(week.start) ?? null}
          selected={week.start === activeWeekStart}
          onSelect={() => { if (!dragGuard.current) onSelect(index); }}
        />
      ))}
    </div>
  );
}
