/** When the iPad makes a sound again. Pure timing rules; the store plays the sound. */

/** A new order nobody has touched or seen: again every 20 s for 3 min, then every 60 s. */
export const REPEAT_MS = 20_000;
export const REPEAT_SLOW_MS = 60_000;
export const REPEAT_FAST_FOR_MS = 3 * 60_000;
/** Offline: first sound after 15 s (a short blip stays quiet), then every 30 s. */
export const OFFLINE_FIRST_MS = 15_000;
export const OFFLINE_REPEAT_MS = 30_000;

export function repeatDue(now: number, since: number, last: number): boolean {
  return now - last >= (now - since < REPEAT_FAST_FOR_MS ? REPEAT_MS : REPEAT_SLOW_MS);
}

export function offlineDue(now: number, since: number, last: number | null): boolean {
  if (now - since < OFFLINE_FIRST_MS) return false;
  return last === null || now - last >= OFFLINE_REPEAT_MS;
}
