import { ArrowRight, Check } from 'lucide-react';
import type { CarriedTask } from '../services/dailiesService';
import { dayLabel } from '../timeline';

/** Rastro no dia de origem: estava aqui, não foi concluído e seguiu adiante. */
export function DailyCarriedNote({ item, onFollow }: { item: CarriedTask; onFollow(item: CarriedTask): void }) {
  const done = item.row_key === 'execucao';
  const Icon = done ? Check : ArrowRight;
  return (
    <button type="button" className="daily-carried" onClick={() => onFollow(item)}>
      <span>{item.title}</span>
      <small><Icon size={11} aria-hidden="true" />{done ? 'Feita em' : 'Foi para'} {dayLabel(item.day)}</small>
    </button>
  );
}
