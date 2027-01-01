/**
 * "To make" strip on the board (Q13): what is waiting to be made across New + Preparing,
 * by item and every option that changes what goes in the cup (iced, size, sugar, extras),
 * so an oat drink is never counted with a dairy one. Notes stay on the cards. Hot,
 * regular and normal sugar are the defaults and are not repeated in the label
 * ("3 Iced Latte · 2 Iced Latte · + Oat milk").
 */
import '#lib/i18n/en-staff.ts';
import { t, tOr } from '#lib/i18n/index.svelte.ts';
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
      const qty = l.qty - (l.refunded_qty ?? 0); // given back: not to be made
      if (qty <= 0) continue;
      const temp = l.options?.temp ?? '';
      const size = l.options?.size === 'large' ? 'large' : '';
      const sugar = l.options?.sugar === 100 ? undefined : l.options?.sugar;
      const extras = [...(l.options?.extras ?? [])].sort();
      const key = [l.item_id ?? l.name, temp, size, sugar ?? '', extras.join('+')].join('|');
      const drink = [temp === 'iced' ? t('opt.iced') : '', size ? t('opt.large') : '', l.name]
        .filter(Boolean)
        .join(' ');
      const label = [
        drink,
        ...extras.map((code) => `+ ${tOr(`opt.${code}`, code)}`),
        sugar === undefined ? '' : t(`opt.sugar${sugar}`)
      ]
        .filter(Boolean)
        .join(' · ');
      const cur = acc.get(key);
      if (cur) cur.qty += qty;
      else acc.set(key, { key, label, qty });
    }
  }
  return [...acc.values()].sort((a, b) => b.qty - a.qty || a.label.localeCompare(b.label));
}
