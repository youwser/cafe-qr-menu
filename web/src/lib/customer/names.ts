/**
 * Item and category names in the customer's language, from the menu's own i18n data.
 * Descriptions come the same way. No translation stored: the original (English) text.
 * Orders and the staff board always keep the stored names.
 */
import { locale, type Locale } from '#lib/i18n/index.svelte.ts';

/** menu_items.i18n is `{zh: {name}}`, categories.name_i18n is `{zh: "…"}`. */
export type NameI18n =
  Record<string, string | { name?: string; description?: string }> | null | undefined;

export function nameIn(lang: Locale, original: string, i18n: NameI18n): string {
  if (lang === 'en') return original;
  const entry = i18n?.[lang];
  const name = typeof entry === 'string' ? entry : entry?.name;
  return name?.trim() || original;
}

export const itemName = (item: { name: string; i18n?: NameI18n }): string =>
  nameIn(locale(), item.name, item.i18n);

export function descriptionIn(lang: Locale, original: string, i18n: NameI18n): string {
  if (lang === 'en') return original;
  const entry = i18n?.[lang];
  return (typeof entry === 'object' && entry.description?.trim()) || original;
}

export const itemDescription = (item: { description: string; i18n?: NameI18n }): string =>
  descriptionIn(locale(), item.description, item.i18n);
