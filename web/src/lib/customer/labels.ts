/** Human-readable option summaries ("Iced · Large · Less sugar · + Oat milk"). */
import { t, tOr } from '#lib/i18n/index.svelte.ts';
import type { NormalizedOptions } from '#lib/shared.ts';
import type { OrderStatus } from '#lib/status.ts';
import { optionParts, type LineOptions } from './menu.ts';

export function optionLabel(kind: 'temp' | 'size' | 'sugar' | 'extra', value: string): string {
  if (kind === 'temp') return value === 'iced' ? t('opt.iced') : t('opt.hot');
  if (kind === 'size') return value === 'large' ? t('opt.large') : t('opt.regular');
  if (kind === 'sugar') return tOr(`opt.sugar${value}`, value);
  return tOr(`opt.${value}`, value);
}

export function optionSummary(o: NormalizedOptions | LineOptions): string {
  return optionParts(o, optionLabel).join(' · ');
}

/** Toast after adding: "Added Latte · Iced, Large" (or "Added 2 × Latte …"). */
export function addedMessage(
  name: string,
  qty: number,
  o: NormalizedOptions | LineOptions
): string {
  const what = qty > 1 ? t('menu.addedN', { n: qty, name }) : t('menu.added', { name });
  const opts = optionParts(o, optionLabel).join(', ');
  return opts ? `${what} · ${opts}` : what;
}

/**
 * What the status page's live region says when the status changes. Each message names
 * its status once ("Ready! Please collect…"): never prefix the status label as well
 * ("Ready. Ready! …").
 */
export function statusAnnouncement(status: OrderStatus): string {
  return t(`statusMsg.${status}`);
}
