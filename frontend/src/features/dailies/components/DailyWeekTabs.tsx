import { useEffect, useRef, type MutableRefObject } from 'react';
import { useDroppable } from '@dnd-kit/core';
import { Check } from 'lucide-react';
import type { DailyWeek } from '../weeks';
import { weekPhase, type WeekPhase, type WeekSummary } from '../timeline';

export const WEEK_DROP_PREFIX = 'week:';

const PHASE_LABEL: Record<WeekPhase, string> = { past: 'Passada', current: 'Atual', future: 'Futura' };

function statusText(phase: WeekPhase, sum: WeekSummary): string {
  if (!sum.total) return phase === 'past' ? 'Sem tarefas' : 'Livre';
  if (phase === 'future' && !sum.done) return `${sum.total} no plano`;
  if (phase === 'past') return sum.open ? `${sum.open} ${sum.open === 1 ? 'não feita' : 'não feitas'}` : 'Sem pendências';
  return `${sum.done}/${sum.total} feitas`;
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
  const complete = phase === 'past' && summary !== null && summary.total > 0 && !summary.open;
  return (
    <button ref={setNodeRef} type="button" role="tab" aria-selected={selected} data-phase={phase}
      className={`diarias__week${isOver ? ' diarias__week--over' : ''}`} onClick={onSelect}
    >
      <span className="diarias__week-top">
        <span className="diarias__week-index">S{week.index}</span>
        <span className="diarias__week-range">{week.label}</span>
      </span>
      <span className="diarias__week-status" data-late={(phase !== 'future' && (summary?.late ?? 0) > 0) || undefined}>
        <span className="diarias__week-phase">{PHASE_LABEL[phase]}</span>
        {complete && <Check size={11} aria-hidden="true" />}
        {summary ? statusText(phase, summary) : ' '}
      </span>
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
    if (box && tab) box.scrollLeft = tab.offsetLeft - box.offsetLeft - (box.clientWidth - tab.offsetWidth) / 2;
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
