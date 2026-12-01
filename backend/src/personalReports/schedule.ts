import { localDate } from '../reminders/preview';

export const REPORT_TIME_ZONE = 'America/Sao_Paulo';

export interface PersonalSchedule {
  enabled: boolean;
  verified_at: Date | string | null;
  effective_at: Date | string | null;
  local_times: string[];
}

export function localClock(at: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: REPORT_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(at);
}

function minuteOf(clock: string): number {
  const [hour, minute] = clock.slice(0, 5).split(':').map(Number);
  return hour! * 60 + minute!;
}

export function dueTimes(settings: PersonalSchedule, now: Date): string[] {
  if (!settings.enabled || !settings.verified_at || !settings.effective_at) return [];
  const date = localDate(now, REPORT_TIME_ZONE);
  const clock = localClock(now);
  const effectiveAt = new Date(settings.effective_at);
  return settings.local_times.map((time) => time.slice(0, 5)).filter((time) => {
    const elapsed = minuteOf(clock) - minuteOf(time);
    return elapsed >= 0 && elapsed <= 60
      && !(localDate(effectiveAt, REPORT_TIME_ZONE) === date && localClock(effectiveAt) > time);
  });
}

export function normalizeBrazilianPhone(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  const withCountry = digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
  return /^55[1-9][0-9]{9,10}$/.test(withCountry) ? withCountry : null;
}
