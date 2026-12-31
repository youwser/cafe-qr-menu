/**
 * Pure display helpers for the staff app (time zones, option summaries, labels).
 * Times are shown in the business time zone (settings.timezone, Asia/Kuala_Lumpur),
 * not the iPad's, so they match the server's business day and the CSV export.
 */
import '#lib/i18n/en-staff.ts';
import { t, tOr } from '#lib/i18n/index.svelte.ts';
import type { NormalizedOptions } from '#lib/shared.ts';
import type { PaymentMethod } from '#lib/status.ts';

export const DEFAULT_TZ = 'Asia/Kuala_Lumpur';

function parts(d: Date, tz: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(d)) {
    out[p.type] = p.value;
  }
  return out;
}

/** Business day (YYYY-MM-DD) of an instant in the given time zone. */
export function businessDate(at: Date | string | number, tz = DEFAULT_TZ): string {
  const p = parts(new Date(at), tz);
  return `${p.year}-${p.month}-${p.day}`;
}

/** "HH:MM" in the business time zone. */
export function clockTime(at: Date | string | number, tz = DEFAULT_TZ): string {
  const p = parts(new Date(at), tz);
  return `${p.hour}:${p.minute}`;
}

/** "10:42 am" / "12:05 pm" in the business time zone (staff top bar, banners). */
export function clock12(at: Date | string | number, tz = DEFAULT_TZ): string {
  const p = parts(new Date(at), tz);
  const h = Number(p.hour);
  return `${h % 12 || 12}:${p.minute} ${h < 12 ? 'am' : 'pm'}`;
}

/** "8 am", "12 pm", "5 pm" (sales chart). */
export function hourLabel(h: number): string {
  return `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`;
}

/** Hour of day 0..23 in the business time zone. */
export function hourOf(at: Date | string | number, tz = DEFAULT_TZ): number {
  return Number(parts(new Date(at), tz).hour);
}

/** Whole minutes elapsed between `since` and `now` (never negative). */
export function minutesSince(since: string | number | Date, now: number): number {
  return Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000));
}

/** Waiting time since paid (Q12): amber from AGE_WARN_MIN, red from AGE_LATE_MIN. */
export const AGE_WARN_MIN = 5;
export const AGE_LATE_MIN = 10;

export type AgeLevel = 'ok' | 'warn' | 'late';

export function ageLevel(since: string, now: number): AgeLevel {
  const m = minutesSince(since, now);
  return m >= AGE_LATE_MIN ? 'late' : m >= AGE_WARN_MIN ? 'warn' : 'ok';
}

/** "2 min ago" · "6 min · waiting" · "12 min · late": the words carry it, not the colour. */
export function waitLabel(since: string, now: number): string {
  const level = ageLevel(since, now);
  if (level === 'ok') return ageLabel(since, now);
  const m = minutesSince(since, now);
  const span =
    m < 60 ? t('board.min', { n: m }) : t('board.hmin', { h: Math.floor(m / 60), m: m % 60 });
  return t(level === 'late' ? 'board.late' : 'board.waiting', { span });
}

export function ageLabel(since: string, now: number): string {
  const m = minutesSince(since, now);
  if (m < 1) return t('board.justNow');
  if (m < 60) return t('board.minAgo', { n: m });
  return t('board.hAgo', { h: Math.floor(m / 60), m: m % 60 });
}

/**
 * Short option summary for tickets and cards, e.g. "Iced · Large · Less sugar · + Oat milk".
 * Defaults (hot, regular, 100% sugar) are shown only when `full` is true, except
 * temperature which baristas always need to see.
 */
export function optionSummary(
  o: NormalizedOptions | null | undefined,
  opts: { icedOnly?: boolean; full?: boolean } = {}
): string {
  const out: string[] = [];
  if (!o) return '';
  if (o.temp) out.push(t(o.temp === 'iced' ? 'opt.iced' : 'opt.hot'));
  else if (opts.icedOnly) out.push(t('opt.iced'));
  if (o.size === 'large') out.push(t('opt.large'));
  else if (o.size === 'regular' && opts.full) out.push(t('opt.regular'));
  if (o.sugar !== undefined && (o.sugar !== 100 || opts.full)) {
    out.push(t(`opt.sugar${o.sugar}`));
  }
  for (const code of o.extras ?? []) out.push(`+ ${tOr(`opt.${code}`, code)}`);
  return out.join(' · ');
}

export function methodShort(m: PaymentMethod): string {
  return t(`method.short.${m}`);
}
