/**
 * Character limits for text inputs, counted like the server (code points), not like the
 * native `maxlength` (UTF-16 units, which stops an emoji note at half the limit).
 * Inputs keep `maxlength={charLimitUnits(max)}` as a hard ceiling and call clampInput()
 * on every input event.
 */
import { truncateChars } from '#lib/shared.ts';

/** maxlength that never cuts below `max` characters (a code point is ≤ 2 UTF-16 units). */
export const charLimitUnits = (max: number): number => max * 2;

/** Cut the field to `max` characters in place; returns the (possibly shortened) value. */
export function clampInput(el: HTMLInputElement | HTMLTextAreaElement, max: number): string {
  const v = truncateChars(el.value, max);
  if (v !== el.value) el.value = v;
  return v;
}
