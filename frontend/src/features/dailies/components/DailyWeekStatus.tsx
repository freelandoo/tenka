import { History } from 'lucide-react';
import { plural, type WeekSummary } from '../timeline';

/** Só em semana encerrada: avisa que ali é passado e como terminou. */
export function DailyWeekStatus({ summary, carriedCount }: { summary: WeekSummary; carriedCount: number }) {
  return (
    <div className="diarias__status-bar">
      <History size={16} aria-hidden="true" />
      <strong>Semana encerrada</strong>
      <span>{summary.done} de {plural(summary.total, 'feita', 'feitas')}</span>
      {carriedCount > 0 && <span>{plural(carriedCount, 'levada adiante', 'levadas adiante')}</span>}
      {summary.late > 0 && (
        <span><b>{plural(summary.late, 'não feita', 'não feitas')}</b>, em Pendentes na semana atual</span>
      )}
    </div>
  );
}
