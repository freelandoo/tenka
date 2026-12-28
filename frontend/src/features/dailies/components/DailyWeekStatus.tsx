import { CalendarCheck, CalendarClock, History } from 'lucide-react';
import type { DailyWeek } from '../weeks';
import { dayLabel, daysBetween, plural, weekPhase, type WeekSummary } from '../timeline';

const HEADING = { past: 'Semana encerrada', current: 'Semana atual', future: 'Semana futura' } as const;
const ICON = { past: History, current: CalendarCheck, future: CalendarClock } as const;

/** Uma linha que responde "que semana é esta e como ela está". */
export function DailyWeekStatus({ week, today, summary, carriedCount, onGoToday }: {
  week: DailyWeek;
  today: string;
  summary: WeekSummary;
  carriedCount: number;
  onGoToday(): void;
}) {
  const phase = weekPhase(week, today);
  const Icon = ICON[phase];
  const facts: string[] = [];
  if (phase === 'current') facts.push(`Hoje é ${dayLabel(today)}`);
  if (phase === 'future') {
    const wait = daysBetween(today, week.start);
    facts.push(wait === 1 ? 'Começa amanhã' : `Começa em ${wait} dias`);
    facts.push(plural(summary.total, 'tarefa planejada', 'tarefas planejadas'));
  } else {
    facts.push(`${summary.done} de ${plural(summary.total, 'feita', 'feitas')}`);
  }
  if (carriedCount) facts.push(plural(carriedCount, 'levada adiante', 'levadas adiante'));

  return (
    <div className="diarias__status-bar" data-phase={phase}>
      <Icon size={18} aria-hidden="true" />
      <p>
        <strong>{HEADING[phase]}</strong>
        {facts.map((fact) => <span key={fact}>{fact}</span>)}
        {phase !== 'future' && summary.late > 0 && (
          <span className="diarias__status-late">
            {phase === 'past' ? plural(summary.late, 'não feita', 'não feitas')
              : `${plural(summary.late, 'atrasada', 'atrasadas')} nesta semana`}
          </span>
        )}
      </p>
      {phase !== 'current' && (
        <button type="button" className="panel-btn panel-btn--sm" onClick={onGoToday}>Ir para a semana atual</button>
      )}
      {phase === 'past' && summary.late > 0 && (
        <small>O que não foi feito também aparece em Pendentes, na semana atual.</small>
      )}
    </div>
  );
}
