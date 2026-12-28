import { useEffect, useState } from 'react';
import { todayISO } from '../weeks';

/** Hoje em ISO, que vira sozinho à meia-noite: o painel costuma ficar aberto. */
export function useToday(): string {
  const [today, setToday] = useState(() => todayISO());
  useEffect(() => {
    const check = () => setToday(todayISO());
    const timer = window.setInterval(check, 60_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return today;
}
