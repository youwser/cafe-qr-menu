/**
 * settings.online_hours in the shop's timezone: is online ordering open now, and if not,
 * when does it open next? null = no schedule (always open). Keys are ISO weekdays
 * ("1" = Monday); a null or missing day is closed; close is exclusive. The server is the
 * authority (`shop_closed`); this only says so before the customer tries to pay.
 */
export type OnlineHours = Partial<Record<number | string, { open: string; close: string } | null>>;

export interface NextOpening {
  /** 0 = later today, 1 = tomorrow, … 7 = the same weekday next week. */
  inDays: number;
  /** ISO weekday, 1 = Monday. */
  weekday: number;
  time: string;
}

export type OpenState = { open: true } | { open: false; next: NextOpening | null };

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function shopClock(now: number, timeZone: string): { weekday: number; time: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return {
    weekday: DAYS.indexOf(get('weekday')) + 1,
    time: `${get('hour')}:${get('minute')}`
  };
}

export function openState(
  hours: OnlineHours | null | undefined,
  now: number,
  timeZone: string
): OpenState {
  if (!hours) return { open: true };
  const { weekday, time } = shopClock(now, timeZone);
  const today = hours[weekday];
  if (today && time >= today.open && time < today.close) return { open: true };
  for (let inDays = 0; inDays <= 7; inDays++) {
    const day = ((weekday - 1 + inDays) % 7) + 1;
    const h = hours[day];
    if (h && (inDays > 0 || time < h.open)) {
      return { open: false, next: { inDays, weekday: day, time: h.open } };
    }
  }
  return { open: false, next: null };
}
