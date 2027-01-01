/** The language choice: pure helpers (no Svelte), so they can be unit tested. */
import type { KV } from '#lib/customer/persist.ts';
import type { MessageKey } from './en.ts';

export const LOCALES = ['en', 'ms', 'zh'] as const;
export type Locale = (typeof LOCALES)[number];

/** Each language in its own name: never translated. */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: 'English',
  ms: 'Bahasa Malaysia',
  zh: '中文'
};

export const LOCALE_KEY = 'kopi-lang';
/** The policy pages' old switch: a Bahasa choice made there still counts. */
const OLD_LEGAL_KEY = 'kopi-legal-lang';

const isLocale = (v: unknown): v is Locale => (LOCALES as readonly unknown[]).includes(v);

/** The remembered choice, else the browser language if Malay or Chinese, else English. */
export function detectLocale(store: KV | null, browserLanguage: string | undefined): Locale {
  try {
    const saved = store?.getItem(LOCALE_KEY);
    if (isLocale(saved)) return saved;
    if (store?.getItem(OLD_LEGAL_KEY) === 'ms') return 'ms';
  } catch {
    /* storage blocked: go by the browser */
  }
  const base = browserLanguage?.toLowerCase().split('-')[0];
  return base === 'ms' || base === 'zh' ? base : 'en';
}

export function storeLocale(store: KV | null, locale: Locale): void {
  try {
    store?.setItem(LOCALE_KEY, locale);
  } catch {
    /* private mode: the choice lasts until the page is closed */
  }
}

/** The Chinese text is Simplified. */
export const htmlLang = (l: Locale): string => (l === 'zh' ? 'zh-Hans' : l);

/**
 * Staff screens stay English (one owner, one shared iPad), so these keys have no ms/zh
 * text. Every other key must be in both dictionaries (dictionaries.test.ts).
 */
const STAFF_ONLY =
  /^(staff|shift|conn|board|cancel|cash|menuMgr|stats|csv|err|method\.short)\.|^demo\.(note|loginHint|simulateOrder|disconnect|reconnect|expire)$/;

export const isCustomerKey = (key: MessageKey): boolean => !STAFF_ONLY.test(key);
