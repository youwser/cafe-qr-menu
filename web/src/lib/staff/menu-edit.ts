/**
 * Typed prices -> integer sen, by string parsing only (CLAUDE.md §2: never floats), and
 * the "are you sure?" rule for price changes that look like a typing slip.
 */
import { parseRinggitToSen, senToDecimalString } from '#lib/shared.ts';

/** "12.50", "12", "RM 12.50" -> sen. Anything else (commas included) -> null. */
export function parsePriceInput(text: string): number | null {
  try {
    return parseRinggitToSen(text.replace(/^\s*rm/i, ''));
  } catch {
    return null;
  }
}

/** Sen -> the text she would type ("12.50"). */
export function priceInputValue(sen: number): string {
  return sen > 0 ? senToDecimalString(sen) : '0.00';
}

/** A change of half or more, or RM 10 or more; a new price under RM 1 or over RM 30. */
export function unusualPrice(before: number | null, after: number): boolean {
  if (before === after) return false;
  if (before === null || before === 0) return after < 100 || after > 3000;
  const diff = Math.abs(after - before);
  return diff * 2 >= before || diff >= 1000;
}
