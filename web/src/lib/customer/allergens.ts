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
    .map((typed) => lookup(typed.toLowerCase(), typed))
    .join(', ');
}

export function allergenText(stored: string): string {
  if (locale() === 'en') return stored;
  return translateAllergens(stored, (word, typed) => tOr(`allergen.${word}`, typed));
}
