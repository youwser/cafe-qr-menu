/**
 * "To make" strip on the board (Q13): what is waiting to be made across New + Preparing,
 * by item and the options that change what the barista makes (served iced/hot, size).
 * Sugar, extras and notes stay on the cards. Hot and regular are the defaults and are
 * not repeated in the label ("3 Iced Latte · 2 Kopi Peng").
 */
import { t } from '#lib/i18n/index.svelte.ts';
import type { BoardOrder } from './types.ts';

export interface BatchLine {
  key: string;
  label: string;
  qty: number;
}

export function batchSummary(orders: readonly BoardOrder[]): BatchLine[] {
  const acc = new Map<string, BatchLine>();
  for (const o of orders) {
    if (o.status !== 'received' && o.status !== 'preparing') continue;
    for (const l of o.items) {
      const temp = l.options?.temp ?? '';
      const size = l.options?.size === 'large' ? 'large' : '';
      const key = `${l.item_id ?? l.name}|${temp}|${size}`;
      const label = [temp === 'iced' ? t('opt.iced') : '', size ? t('opt.large') : '', l.name]
        .filter(Boolean)
        .join(' ');
      const cur = acc.get(key);
      if (cur) cur.qty += l.qty;
      else acc.set(key, { key, label, qty: l.qty });
    }
  }
  return [...acc.values()].sort((a, b) => b.qty - a.qty || a.label.localeCompare(b.label));
}
