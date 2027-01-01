/**
 * DEMO ONLY: TypeScript version of public.get_today_stats() over in-memory orders,
 * so the demo Sales screen behaves like the real one. Same rules: paid orders of the
 * business day; cancelled excluded from sales and reported separately.
 */
import { hourOf } from '#lib/staff/format.ts';
import type { BoardOrder, DayStats } from '#lib/staff/types.ts';

/** What she keeps: single items given back are taken off. */
const net = (o: BoardOrder) => o.total_sen - (o.status === 'cancelled' ? 0 : (o.refund_sen ?? 0));
const sum = (xs: readonly BoardOrder[]) => xs.reduce((n, o) => n + net(o), 0);

const done = (o: BoardOrder) =>
  o.refund_done_sen ?? (o.refund_status === 'done' ? (o.refund_sen ?? 0) : 0);

export function computeDayStats(orders: readonly BoardOrder[], date: string, tz: string): DayStats {
  const day = orders.filter((o) => o.business_date === date);
  const ok = day.filter((o) => o.status !== 'cancelled');
  const cancelled = day.filter((o) => o.status === 'cancelled');
  const byHour = new Map<number, { orders: number; sales_sen: number }>();
  for (const o of ok) {
    const h = hourOf(o.paid_at, tz);
    const cur = byHour.get(h) ?? { orders: 0, sales_sen: 0 };
    byHour.set(h, { orders: cur.orders + 1, sales_sen: cur.sales_sen + net(o) });
  }
  const qty = new Map<string, number>();
  for (const o of ok)
    for (const l of o.items)
      qty.set(l.name, (qty.get(l.name) ?? 0) + l.qty - (l.refunded_qty ?? 0));
  const pending = ok.filter((o) => o.cash_pending);
  return {
    business_date: date,
    order_count: ok.length,
    gross_sen: sum(ok),
    online_sen: sum(ok.filter((o) => o.payment_method !== 'cash')),
    cash_sen: sum(ok.filter((o) => o.payment_method === 'cash')),
    tng_sen: sum(ok.filter((o) => o.payment_method === 'tng')),
    duitnow_sen: sum(ok.filter((o) => o.payment_method === 'duitnow')),
    // integer sen, rounded like SQL round(avg())
    avg_sen: ok.length ? Math.round(sum(ok) / ok.length) : 0,
    cash_pending_count: pending.length,
    cash_pending_sen: sum(pending),
    cancelled_count: cancelled.length,
    cancelled_sen: sum(cancelled),
    cash_received_sen: sum(ok.filter((o) => o.payment_method === 'cash' && !o.cash_pending)),
    refunded_sen: day.reduce((n, o) => n + done(o), 0),
    refund_owed_sen: day.reduce((n, o) => n + (o.refund_sen ?? 0) - done(o), 0),
    by_hour: [...byHour.entries()].sort((a, b) => a[0] - b[0]).map(([hour, v]) => ({ hour, ...v })),
    top_items: [...qty.entries()]
      .filter(([, q]) => q > 0)
      .map(([name, q]) => ({ name, qty: q }))
      .sort((a, b) => b.qty - a.qty || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .slice(0, 10)
  };
}
