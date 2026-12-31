/**
 * i18n entry point. ALL user-facing strings go through t().
 * English is built in; Bahasa Malaysia and 中文 are separate chunks, downloaded only
 * when used. Because `current` is reactive ($state), templates re-render on change.
 * Staff screens stay English whatever the customer chose (useEnglish).
 */
import { en as customerText, type MessageKey, type Messages } from './en.ts';
import { detectLocale, htmlLang, storeLocale, type Locale } from './locale.ts';
import { pluralKey, translate, type Vars } from './translate.ts';
import { browserStorage } from '#lib/customer/persist.ts';

/** Customer text; the staff screens add theirs (en-staff.ts) before they render. */
const en: Messages = { ...customerText } as Messages;
export function addStaffText(text: Partial<Messages>): void {
  Object.assign(en, text);
}

const loaders: Record<Exclude<Locale, 'en'>, () => Promise<Partial<Messages>>> = {
  ms: () => import('./ms.ts').then((m) => m.ms),
  zh: () => import('./zh.ts').then((m) => m.zh)
};
const dictionaries: Partial<Record<Locale, Partial<Messages>>> = { en };

let chosen = $state<Locale>('en');
let englishOnly = $state(false);
let wanted: Locale = 'en';
let started = false;

/** The language on screen. */
export function locale(): Locale {
  return englishOnly ? 'en' : chosen;
}

function paintLang(): void {
  if (typeof document !== 'undefined') document.documentElement.lang = htmlLang(locale());
}

/** False if the dictionary could not be downloaded (the current language stays). */
async function show(next: Locale): Promise<boolean> {
  wanted = next;
  if (next !== 'en' && !dictionaries[next]) {
    try {
      dictionaries[next] = await loaders[next]();
    } catch {
      return false;
    }
  }
  if (wanted !== next) return true; // a later tap won
  chosen = next;
  paintLang();
  return true;
}

/** Before the first customer page renders: the remembered or browser language. */
export async function initLocale(): Promise<void> {
  if (started || typeof navigator === 'undefined') return;
  started = true;
  await show(detectLocale(browserStorage(), navigator.language));
}

/** The customer picked a language: remember it on this phone. */
export async function setLocale(next: Locale): Promise<void> {
  storeLocale(browserStorage(), next);
  await show(next);
}

/** The staff screens: English while they are mounted. */
export function useEnglish(on: boolean): void {
  englishOnly = on;
  paintLang();
}

export function t(key: MessageKey, vars?: Vars): string {
  return translate(dictionaries[locale()] ?? en, en, key, vars);
}

/** The English text, for English documents shown under another language. */
export function tEnglish(key: MessageKey): string {
  return translate(en, en, key);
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

export type { MessageKey, Locale };
