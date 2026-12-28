/**
 * The owner types allergens in English ("Wheat, milk"). In another language each word we
 * know is translated and every other word is shown exactly as typed: nothing is dropped
 * or guessed, because someone may rely on it.
 */
import { locale, tOr } from '#lib/i18n/index.svelte.ts';

export function translateAllergens(
  stored: string,
  lookup: (word: string, typed: string) => string
): string {
  return stored
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((typed) => {
      // "Oats (gluten)": translated only if both words are known, else exactly as typed
      const m = /^([^()]+?)\s*\(([^()]+)\)$/.exec(typed);
      if (m) {
        const [a, b] = [m[1]!, m[2]!].map((w) => lookup(w.toLowerCase(), ''));
        return a && b ? `${a} (${b})` : typed;
      }
      return lookup(typed.toLowerCase(), typed);
    })
    .join(', ');
}

export function allergenText(stored: string): string {
  if (locale() === 'en') return stored;
  return translateAllergens(stored, (word, typed) => tOr(`allergen.${word}`, typed));
}

/** The item's allergens plus those of the chosen extras, each said once. '' if none. */
export function withExtras(
  item: string | null | undefined,
  extras: readonly (string | null | undefined)[]
): string {
  const seen = new Map<string, string>();
  for (const part of [item, ...extras].flatMap((s) => (s ?? '').split(','))) {
    const typed = part.trim();
    if (typed && !seen.has(typed.toLowerCase())) seen.set(typed.toLowerCase(), typed);
  }
  return [...seen.values()].join(', ');
}
