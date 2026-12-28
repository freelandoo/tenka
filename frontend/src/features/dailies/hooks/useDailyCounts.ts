import { useEffect, useState } from 'react';
import { subscribeRealtime } from '../../../lib/api/events';
import { fetchCounts, type DailyCountRow } from '../services/dailiesService';

const REALTIME_DEBOUNCE_MS = 500;

/**
 * Contagem das semanas do mês para as abas. null enquanto não carrega ou se
 * falhar: a aba fica sem número, nunca com zero inventado.
 */
export function useDailyCounts(startDay: string, endDay: string): DailyCountRow[] | null {
  const [rows, setRows] = useState<DailyCountRow[] | null>(null);
  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const load = () => fetchCounts(startDay, endDay)
      .then((next) => { if (active) setRows(next); })
      .catch(() => undefined);
    setRows(null);
    void load();
    const unsubscribe = subscribeRealtime(['daily_tasks'], () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void load(), REALTIME_DEBOUNCE_MS);
    });
    return () => {
      active = false;
      window.clearTimeout(timer);
      unsubscribe();
    };
  }, [startDay, endDay]);
  return rows;
}
