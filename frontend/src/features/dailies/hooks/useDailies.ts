import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DailyRowKey, DailyTaskRow } from '../../../lib/supabase/database.types';
import { subscribeRealtime } from '../../../lib/api/events';
import * as service from '../services/dailiesService';

/** Debounce curto para juntar a rajada de NOTIFY de um move num refetch só. */
const REALTIME_DEBOUNCE_MS = 300;

export const DAILY_ROWS: readonly DailyRowKey[] = ['planejamento', 'execucao'] as const;

export const DAILY_ROW_LABELS: Record<DailyRowKey, string> = {
  planejamento: 'A fazer',
  execucao: 'Feitas',
};

/** Uma célula da grade é o cruzamento de um dia com uma das duas linhas. */
export function cellKey(day: string, row: DailyRowKey): string {
  return `${day}|${row}`;
}

export type DailiesStatus = 'loading' | 'ready' | 'error';

export interface MoveResult {
  ok: boolean;
  message?: string;
}

interface UseDailiesResult {
  status: DailiesStatus;
  /** Post-its por célula, ordenados por `position`. */
  cells: Map<string, DailyTaskRow[]>;
  taskById: Map<string, DailyTaskRow>;
  /** Planejados antes do intervalo e ainda abertos; vazio fora da semana atual. */
  overdue: DailyTaskRow[];
  /** Eram deste intervalo, não foram concluídos e seguiram adiante. */
  carried: service.CarriedTask[];
  refresh(): Promise<void>;
  /** Move otimista: aplica local, persiste via RPC, restaura se falhar. */
  move(id: string, toDay: string, toRow: DailyRowKey, toIndex?: number): Promise<MoveResult>;
  /** Feito, remarcar ou descartar um ou vários post-its. */
  settle(ids: string[], action: service.SettleAction): Promise<MoveResult>;
}

function groupByCell(tasks: DailyTaskRow[]): Map<string, DailyTaskRow[]> {
  const cells = new Map<string, DailyTaskRow[]>();
  for (const task of tasks) {
    const key = cellKey(task.day, task.row_key);
    const list = cells.get(key);
    if (list) list.push(task);
    else cells.set(key, [task]);
  }
  for (const list of cells.values()) list.sort((a, b) => a.position - b.position);
  return cells;
}

/**
 * Carrega e movimenta os post-its de UMA semana. Trocar de semana, mês ou ano
 * simplesmente muda o intervalo — em memória ficam os 7 dias e, na semana
 * atual, o que sobrou aberto de antes, sempre com a data original.
 */
export function useDailies(
  startDay: string | null,
  endDay: string | null,
  enabled: boolean,
  includeOverdue = false,
): UseDailiesResult {
  const [tasks, setTasks] = useState<DailyTaskRow[]>([]);
  const [carried, setCarried] = useState<service.CarriedTask[]>([]);
  const [status, setStatus] = useState<DailiesStatus>('loading');
  // Segura o refetch do polling enquanto há movimento otimista em voo, para
  // não sobrescrever o estado local com posições intermediárias.
  const inFlight = useRef(0);
  const refreshVersion = useRef(0);
  const latestRefresh = useRef<() => Promise<void>>(async () => {});

  const refresh = useCallback(async () => {
    if (!startDay || !endDay || inFlight.current > 0) return;
    const version = ++refreshVersion.current;
    try {
      const loaded = await service.fetchRange(startDay, endDay, includeOverdue);
      if (version !== refreshVersion.current) return;
      setTasks(loaded.tasks);
      setCarried(loaded.carried ?? []);
      setStatus('ready');
    } catch {
      if (version === refreshVersion.current) {
        setStatus((current) => (current === 'ready' ? current : 'error'));
      }
    }
  }, [startDay, endDay, includeOverdue]);

  useEffect(() => {
    if (!enabled || !startDay || !endDay) return;
    latestRefresh.current = refresh;
    setStatus('loading');
    void refresh();

    let timer: number | undefined;
    const onChange = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void refresh(), REALTIME_DEBOUNCE_MS);
    };
    const unsubscribe = subscribeRealtime(['daily_tasks'], onChange);
    window.addEventListener('tenka:daily-created', onChange);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      refreshVersion.current += 1;
      window.clearTimeout(timer);
      unsubscribe();
      window.removeEventListener('tenka:daily-created', onChange);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, startDay, endDay, refresh]);

  const move = useCallback(
    async (
      id: string,
      toDay: string,
      toRow: DailyRowKey,
      toIndex?: number,
    ): Promise<MoveResult> => {
      if (inFlight.current > 0) return { ok: false, message: 'Aguarde o movimento anterior terminar.' };
      const snapshot = tasks;
      const task = tasks.find((t) => t.id === id);
      if (!task) return { ok: false, message: 'Post-it não encontrado.' };

      const cells = groupByCell(tasks);
      const fromKey = cellKey(task.day, task.row_key);
      const toKey = cellKey(toDay, toRow);

      const source = (cells.get(fromKey) ?? []).filter((t) => t.id !== id);
      const target = fromKey === toKey ? source : [...(cells.get(toKey) ?? [])];
      const clampedIndex = Math.max(0, Math.min(toIndex ?? target.length, target.length));
      target.splice(clampedIndex, 0, { ...task, day: toDay, row_key: toRow });

      cells.set(fromKey, source);
      cells.set(toKey, target);

      const next: DailyTaskRow[] = [];
      for (const [key, list] of cells) {
        const [day, row] = key.split('|') as [string, DailyRowKey];
        list.forEach((item, index) => {
          next.push({ ...item, day, row_key: row, position: index });
        });
      }

      setTasks(next);
      inFlight.current += 1;
      refreshVersion.current += 1;
      try {
        await service.moveDailyTask(id, toDay, toRow, toIndex === undefined ? undefined : clampedIndex);
        return { ok: true };
      } catch (error) {
        setTasks(snapshot);
        return {
          ok: false,
          message: error instanceof Error ? error.message : 'Falha ao mover o post-it.',
        };
      } finally {
        inFlight.current -= 1;
        void latestRefresh.current();
      }
    },
    [tasks],
  );

  const settle = useCallback(async (ids: string[], action: service.SettleAction): Promise<MoveResult> => {
    if (inFlight.current > 0) return { ok: false, message: 'Aguarde a alteração anterior terminar.' };
    inFlight.current += 1;
    refreshVersion.current += 1;
    try {
      const settled = await service.settleDailyTasks(ids, action);
      return settled.length ? { ok: true }
        : { ok: false, message: 'Este post-it já tinha sido resolvido por outra pessoa.' };
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : 'Falha ao atualizar o post-it.' };
    } finally {
      inFlight.current -= 1;
      void latestRefresh.current();
    }
  }, []);

  const cells = useMemo(() => groupByCell(tasks), [tasks]);
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const overdue = useMemo(
    () => (startDay && includeOverdue
      ? tasks.filter((t) => t.row_key === 'planejamento' && t.day < startDay) : []),
    [tasks, startDay, includeOverdue],
  );

  return { status, cells, taskById, overdue, carried, refresh, move, settle };
}
