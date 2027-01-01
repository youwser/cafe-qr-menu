/** Days and times in the customer's language (all pure formatting). */
import { locale, type Locale } from '#lib/i18n/index.svelte.ts';

const TAGS: Record<Locale, string> = { en: 'en-MY', ms: 'ms-MY', zh: 'zh-CN' };

const format = (date: number, options: Intl.DateTimeFormatOptions, timeZone = 'UTC') =>
  new Intl.DateTimeFormat(TAGS[locale()], { ...options, timeZone }).format(date);

/** "08:00" (shop time) as the customer reads a clock. */
export function clockText(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  return format(Date.UTC(2024, 0, 1, h, m), { hour: 'numeric', minute: '2-digit' });
}

/** ISO weekday (1 = Monday). 1 January 2024 was a Monday. */
export const dayName = (weekday: number): string =>
  format(Date.UTC(2024, 0, weekday), { weekday: 'long' });

/** When an order was made, in the shop's time: what the owner sees on her list. */
export const orderTime = (ms: number, timeZone: string): string =>
  format(ms, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }, timeZone);

/** "9:10 am" on this phone's clock. */
export const timeOfDay = (at: number): string =>
  new Intl.DateTimeFormat(TAGS[locale()], { hour: 'numeric', minute: '2-digit' }).format(at);
