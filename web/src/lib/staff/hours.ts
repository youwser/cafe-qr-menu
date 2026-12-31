/**
 * Online opening hours (settings.online_hours): null = no schedule; otherwise keys "1".."7"
 * (ISO weekday, 1 = Monday), null or missing = closed, else 24h "HH:MM" in shop time.
 * The server enforces this (order_error shop_closed); this copy is for reminders and forms.
 */
import { clockTime, businessDate, DEFAULT_TZ } from './format.ts';
import type { OnlineHours } from './types.ts';

export const WEEKDAYS = ['1', '2', '3', '4', '5', '6', '7'] as const;

export function closedByHours(
  hours: OnlineHours | null | undefined,
  now: number,
  tz = DEFAULT_TZ
): boolean {
  if (!hours) return false;
  const sunday0 = new Date(`${businessDate(now, tz)}T12:00:00Z`).getUTCDay();
  const day = hours[String(sunday0 || 7)];
  if (!day) return true;
  const hm = clockTime(now, tz);
  return hm < day.open || hm >= day.close;
}

/** A schedule with no open day: nobody can ever order online. */
export function neverOpen(hours: OnlineHours | null | undefined): boolean {
  return !!hours && WEEKDAYS.every((k) => !hours[k]);
}

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The first weekday whose times are wrong, else null. */
export function hoursProblem(hours: OnlineHours): string | null {
  for (const key of WEEKDAYS) {
    const d = hours[key];
    if (d && !(HM.test(d.open) && HM.test(d.close) && d.close > d.open)) return key;
  }
  return null;
}
