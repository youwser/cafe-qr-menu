/** Human-readable option summaries ("Iced · Large · Sugar 50% · + Oat milk"). */
import { t, tOr } from '#lib/i18n/index.svelte.ts';
import type { NormalizedOptions } from '#lib/shared.ts';
import { optionParts, type LineOptions } from './menu.ts';

export function optionLabel(kind: 'temp' | 'size' | 'sugar' | 'extra', value: string): string {
  if (kind === 'temp') return value === 'iced' ? t('opt.iced') : t('opt.hot');
  if (kind === 'size') return value === 'large' ? t('opt.large') : t('opt.regular');
  if (kind === 'sugar') return t('optsum.sugar', { n: value });
  return tOr(`opt.${value}`, value);
}

export function optionSummary(o: NormalizedOptions | LineOptions): string {
  return optionParts(o, optionLabel).join(' · ');
}
