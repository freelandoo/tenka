import { useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { Check, GripVertical, Repeat } from 'lucide-react';
import type { SettleAction } from '../services/dailiesService';
import { dayLabel, daysBetween, nextMonday, plural, type OverdueGroup } from '../timeline';

const COLLAPSED = 3;

interface TrayActions {
  today: string;
  /** Segunda da semana aberta: o que é dela já está no quadro e não se arrasta daqui. */
  weekStart: string;
  /** Sexta a domingo: inclui as atrasadas da própria semana e oferece a próxima segunda. */
  review: boolean;
  ownerName(taskId: string): string | null;
  onOpen(taskId: string): void;
  /** Resolve true quando deu certo; a linha some no recarregamento. */
  onSettle(ids: string[], action: SettleAction): Promise<boolean>;
}

/** O que ficou para trás, com a data original e a decisão ao lado. Fica até alguém decidir. */
export function DailyOverdueTray({ groups, ...actions }: TrayActions & { groups: OverdueGroup[] }) {
  const [expanded, setExpanded] = useState(false);
  if (!groups.length) return null;
  const total = groups.reduce((sum, group) => sum + group.tasks.length, 0);
  const visible = expanded ? groups : groups.slice(0, COLLAPSED);
  return (
    <section className="daily-tray" aria-labelledby="daily-tray-title">
      <header>
        <h3 id="daily-tray-title">{actions.review ? 'Revisão da semana' : 'Pendentes de semanas anteriores'} <span>{total}</span></h3>
        <p>{actions.review ? 'Decida o que ficou para trás antes de fechar a semana.' : 'Ficam aqui até alguém marcar como feita, remarcar ou descartar.'}</p>
      </header>
      <ul>
        {visible.map((group) => <TrayItem key={group.key} group={group} {...actions} />)}
      </ul>
      {groups.length > COLLAPSED && (
        <button type="button" className="panel-btn panel-btn--sm" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? 'Mostrar menos' : `Ver mais ${groups.length - COLLAPSED}`}
        </button>
      )}
    </section>
  );
}

function TrayItem({ group, today, weekStart, review, ownerName, onOpen, onSettle }: TrayActions & { group: OverdueGroup }) {
  const [mode, setMode] = useState<'idle' | 'date' | 'discard'>('idle');
  const [day, setDay] = useState(today);
  const [busy, setBusy] = useState(false);
  const oldest = group.tasks[0];
  const latest = group.tasks[group.tasks.length - 1];
  const many = group.tasks.length > 1;
  const onBoard = oldest.day >= weekStart;
  const { setNodeRef, listeners, attributes, isDragging } = useDraggable({
    id: onBoard ? `review:${oldest.id}` : oldest.id, disabled: many || onBoard || busy,
  });

  async function settle(action: SettleAction) {
    setBusy(true);
    const ok = await onSettle(group.tasks.map((task) => task.id), action);
    setBusy(false);
    if (ok) setMode('idle');
  }

  const age = daysBetween(oldest.day, today);
  const facts = [
    many ? `${group.tasks.length} vezes sem registro desde ${dayLabel(oldest.day)}` : `Era para ${dayLabel(oldest.day)}`,
    `há ${plural(age, 'dia', 'dias')}`,
    !many && oldest.carry_count ? `já adiada ${plural(oldest.carry_count, 'vez', 'vezes')}` : null,
    ownerName(oldest.id),
  ].filter(Boolean);

  return (
    <li ref={setNodeRef} data-postit-color={oldest.color_key} data-dragging={isDragging || undefined}>
      {many || onBoard ? (
        <span className="daily-tray__grip" aria-hidden="true">{many && <Repeat size={14} />}</span>
      ) : (
        <button type="button" className="daily-tray__grip" {...attributes} {...listeners}
          aria-label={`Arrastar ${oldest.title} para um dia`}>
          <GripVertical size={16} aria-hidden="true" />
        </button>
      )}
      <button type="button" className="daily-tray__title" onClick={() => onOpen(latest.id)}>
        <strong>{oldest.title}</strong>
        <span>{facts.join(' · ')}</span>
      </button>
      <div className="daily-tray__actions">
        {mode === 'idle' && <>
          <button type="button" className="panel-btn panel-btn--sm" disabled={busy} onClick={() => void settle({ action: 'done' })}>
            <Check size={14} aria-hidden="true" />{many ? 'Todas feitas' : 'Feita'}
          </button>
          {!many && <>
            <button type="button" className="panel-btn panel-btn--sm" disabled={busy}
              onClick={() => void settle({ action: 'reschedule', day: today })}>Para hoje</button>
            {review && <button type="button" className="panel-btn panel-btn--sm" disabled={busy}
              onClick={() => void settle({ action: 'reschedule', day: nextMonday(today) })}>Próxima segunda</button>}
            <button type="button" className="panel-btn panel-btn--sm" disabled={busy}
              onClick={() => { setDay(today); setMode('date'); }}>Outro dia</button>
          </>}
          <button type="button" className="panel-btn panel-btn--sm panel-btn--ghost" disabled={busy}
            onClick={() => setMode('discard')}>Descartar</button>
        </>}
        {mode === 'date' && <>
          <input type="date" className="panel-input" aria-label={`Novo dia de ${oldest.title}`} autoFocus
            min={today} value={day} onChange={(event) => setDay(event.target.value)} />
          <button type="button" className="panel-btn panel-btn--sm panel-btn--primary" disabled={busy || !day || day < today}
            onClick={() => void settle({ action: 'reschedule', day })}>Remarcar</button>
          <button type="button" className="panel-btn panel-btn--sm" disabled={busy} onClick={() => setMode('idle')}>Voltar</button>
        </>}
        {mode === 'discard' && <>
          <span className="daily-tray__confirm">
            {many ? `Apagar as ${group.tasks.length} do mural?` : 'Apagar do mural?'}
          </span>
          <button type="button" className="panel-btn panel-btn--sm panel-btn--danger" disabled={busy} autoFocus
            onClick={() => void settle({ action: 'discard' })}>Apagar</button>
          <button type="button" className="panel-btn panel-btn--sm" disabled={busy} onClick={() => setMode('idle')}>Voltar</button>
        </>}
      </div>
    </li>
  );
}
