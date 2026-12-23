/** The language chosen on the policy pages, remembered on this phone. */
import type { KV } from '#lib/customer/persist.ts';

export type Lang = 'en' | 'ms';
export const LANG_KEY = 'kopi-legal-lang';

export function readLang(store: KV | null): Lang {
  try {
    return store?.getItem(LANG_KEY) === 'ms' ? 'ms' : 'en';
  } catch {
    return 'en';
  }
}

export function writeLang(store: KV | null, lang: Lang): void {
  try {
    store?.setItem(LANG_KEY, lang);
  } catch {
    /* private mode: the choice lasts until the page is closed */
  }
}
