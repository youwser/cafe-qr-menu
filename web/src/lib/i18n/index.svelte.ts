/**
 * i18n entry point. ALL user-facing strings go through t().
 * v1 ships English only; to add a language, create e.g. zh.ts exporting
 * `Partial<Messages>`, register it in `dictionaries`, and call setLocale('zh').
 * Because `current` is reactive ($state), templates re-render on locale change.
 */
import { en, type MessageKey, type Messages } from './en.ts';
import { ms } from './ms.ts';
import { pluralKey, translate, type Vars } from './translate.ts';

export const LOCALES = ['en'] as const;
export type Locale = (typeof LOCALES)[number];

const dictionaries: Record<Locale, Partial<Messages>> = { en };

let current = $state<Locale>('en');

export function locale(): Locale {
  return current;
}

export function setLocale(next: Locale): void {
  current = next;
  if (typeof document !== 'undefined') document.documentElement.lang = next;
}

export function t(key: MessageKey, vars?: Vars): string {
  return translate(dictionaries[current], en, key, vars);
}

/** A page with its own language switch (the policy pages), whatever the app locale. */
export function tIn(lang: 'en' | 'ms', key: MessageKey): string {
  return translate(lang === 'ms' ? ms : en, en, key);
}

/** True if `key` exists in the English dictionary (for dynamic keys such as categories). */
export function hasKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

/** Translate a dynamic key, or return `fallback` (e.g. the DB name) if it is unknown. */
export function tOr(key: string, fallback: string): string {
  return hasKey(key) ? t(key) : fallback;
}

/** t() for counted messages: tn('cart.items', 3) -> "3 items" */
export function tn(
  base: 'cart.items' | 'board.items' | 'stats.outstandingOrders',
  n: number
): string {
  return t(pluralKey(base, n), { n });
}

export type { MessageKey };
