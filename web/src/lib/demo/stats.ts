/**
 * DEMO ONLY: TypeScript version of public.get_today_stats() over in-memory orders,
 * so the demo Sales screen behaves like the real one. Same rules: paid orders of the
 * business day; cancelled excluded from sales and reported separately.
 */
import { hourOf } from '#lib/staff/format.ts';
import type { BoardOrder, DayStats } from '#lib/staff/types.ts';

const sum = (xs: readonly BoardOrder[]) => xs.reduce((n, o) => n + o.total_sen, 0);

const refunds = (xs: readonly BoardOrder[], status: 'owed' | 'done') =>
  xs.filter((o) => o.refund_status === status).reduce((n, o) => n + (o.refund_sen ?? 0), 0);

export function computeDayStats(orders: readonly BoardOrder[], date: string, tz: string): DayStats {
  const day = orders.filter((o) => o.business_date === date);
  const ok = day.filter((o) => o.status !== 'cancelled');
  const cancelled = day.filter((o) => o.status === 'cancelled');
  const byHour = new Map<number, { orders: number; sales_sen: number }>();
  for (const o of ok) {
    const h = hourOf(o.paid_at, tz);
    const cur = byHour.get(h) ?? { orders: 0, sales_sen: 0 };
    byHour.set(h, { orders: cur.orders + 1, sales_sen: cur.sales_sen + o.total_sen });
  }
  const qty = new Map<string, number>();
  for (const o of ok) for (const l of o.items) qty.set(l.name, (qty.get(l.name) ?? 0) + l.qty);
  const pending = ok.filter((o) => o.cash_pending);
  return {
    business_date: date,
    order_count: ok.length,
    gross_sen: sum(ok),
    online_sen: sum(ok.filter((o) => o.payment_method !== 'cash')),
    cash_sen: sum(ok.filter((o) => o.payment_method === 'cash')),
    tng_sen: sum(ok.filter((o) => o.payment_method === 'tng')),
    fpx_sen: sum(ok.filter((o) => o.payment_method === 'fpx')),
    // integer sen, rounded like SQL round(avg())
    avg_sen: ok.length ? Math.round(sum(ok) / ok.length) : 0,
    cash_pending_count: pending.length,
    cash_pending_sen: sum(pending),
    cancelled_count: cancelled.length,
    cancelled_sen: sum(cancelled),
    cash_received_sen: sum(ok.filter((o) => o.payment_method === 'cash' && !o.cash_pending)),
    refunded_sen: refunds(day, 'done'),
    refund_owed_sen: refunds(day, 'owed'),
    by_hour: [...byHour.entries()].sort((a, b) => a[0] - b[0]).map(([hour, v]) => ({ hour, ...v })),
    top_items: [...qty.entries()]
      .map(([name, q]) => ({ name, qty: q }))
      .sort((a, b) => b.qty - a.qty || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .slice(0, 10)
  };
}
