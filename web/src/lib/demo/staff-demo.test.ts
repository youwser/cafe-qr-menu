import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { businessDate } from '#lib/staff/format.ts';
import { ordersForTab } from '#lib/staff/store.svelte.ts';
import { StaffError } from '#lib/staff/types.ts';
import { createDemoStaffApi } from './staff-demo.ts';

const NOW = Date.parse('2030-03-04T06:00:00Z'); // 14:00 in Kuala Lumpur
let now = NOW;
const make = () => createDemoStaffApi({ now: () => now, latencyMs: 0, storage: null });
const today = businessDate(NOW);

async function signedIn() {
  const api = make();
  await api.signIn('owner@example.com', 'pw');
  return api;
}

async function code(p: Promise<unknown>) {
  try {
    await p;
    return null;
  } catch (e) {
    return e instanceof StaffError ? e.code : 'not-a-staff-error';
  }
}

beforeEach(() => {
  now = NOW;
});
afterEach(() => vi.useRealTimers());

describe('demo staff api', () => {
  it('requires a session for everything (expired session -> auth)', async () => {
    const api = make();
    expect(await api.getSession()).toBeNull();
    expect(await code(api.fetchBoard(today))).toBe('auth');
    expect(await code(api.signIn('', ''))).toBe('auth');
    await api.signIn('owner@example.com', 'x');
    const seen: unknown[] = [];
    api.onAuthChange((s) => seen.push(s));
    api.controls.expireSession();
    expect(seen).toEqual([null]);
    expect(await code(api.fetchMenu())).toBe('auth');
  });

  it('seeds a realistic board with numbered paid orders', async () => {
    const api = await signedIn();
    const orders = await api.fetchBoard(today);
    expect(orders.map((o) => o.order_no)).toEqual(
      Array.from({ length: 12 }, (_, i) => `A${String(i + 1).padStart(3, '0')}`)
    );
    expect(ordersForTab(orders, 'new', today).map((o) => o.pickup_name)).toEqual([
      'Hafiz',
      'Walk-in',
      'Siti'
    ]);
    const done = ordersForTab(orders, 'done', today);
    expect(done[0]!.status_updated_at >= done.at(-1)!.status_updated_at).toBe(true);
  });

  it('just after midnight, every seed order still belongs to today', async () => {
    now = Date.parse('2030-03-04T16:05:00Z'); // 00:05 in Kuala Lumpur
    const api = await signedIn();
    const day = businessDate(now);
    expect(ordersForTab(await api.fetchBoard(day), 'done', day)).toHaveLength(6);
    expect((await api.getStats(null)).order_count).toBe(11);
  });

  it('cash order: priced from the menu, numbered next, cash_pending when not received', async () => {
    const api = await signedIn();
    const r = await api.createCashOrder({
      lines: [
        {
          item_id: 'latte',
          qty: 2,
          options: { temp: 'iced', size: 'large', extras: ['oat_milk'] }
        },
        { item_id: 'croissant', qty: 1 }
      ],
      pickupName: '  ',
      note: ' window ',
      cashReceived: false
    });
    expect(r).toMatchObject({ order_no: 'A013', total_sen: 2 * 1700 + 800, cash_pending: true });
    const o = (await api.fetchBoard(today)).find((x) => x.id === r.order_id)!;
    expect(o).toMatchObject({ status: 'received', pickup_name: 'Walk-in', note: 'window' });
    await api.markCashPaid(r.order_id);
    expect(await code(api.markCashPaid(r.order_id))).toBe('invalid_transition');
  });

  it('mark paid can be undone within 60 s (same window as advance), then not again', async () => {
    const api = await signedIn();
    const base = { pickupName: null, note: null, lines: [{ item_id: 'croissant', qty: 1 }] };
    const r = await api.createCashOrder({ ...base, cashReceived: false });
    const pending = async () =>
      (await api.fetchBoard(today)).find((x) => x.id === r.order_id)!.cash_pending;
    await api.markCashPaid(r.order_id);
    expect(await pending()).toBe(false);
    await api.undoMarkCashPaid(r.order_id);
    expect(await pending()).toBe(true);
    expect(await code(api.undoMarkCashPaid(r.order_id))).toBe('stale_status');
    await api.markCashPaid(r.order_id);
    now += 61_000;
    expect(await code(api.undoMarkCashPaid(r.order_id))).toBe('stale_status');
    expect(await pending()).toBe(false);
    // cash taken at creation was never "marked paid": nothing to undo
    const paid = await api.createCashOrder({ ...base, cashReceived: true });
    expect(await code(api.undoMarkCashPaid(paid.order_id))).toBe('stale_status');
  });

  it('cash order rejects sold-out items and bad options, works while paused', async () => {
    const api = await signedIn();
    await api.setOnlinePaused(true);
    const base = { pickupName: null, note: null, cashReceived: true };
    expect(
      await code(api.createCashOrder({ ...base, lines: [{ item_id: 'almond', qty: 1 }] }))
    ).toBe('item_sold_out');
    expect(
      await code(
        api.createCashOrder({
          ...base,
          lines: [{ item_id: 'croissant', qty: 1, options: { temp: 'iced' } }]
        })
      )
    ).toBe('invalid_option');
    await api.setSoldOut('almond', false);
    await expect(
      api.createCashOrder({ ...base, lines: [{ item_id: 'almond', qty: 1 }] })
    ).resolves.toMatchObject({ total_sen: 1100 });
    expect((await api.fetchMenu()).onlinePaused).toBe(true);
  });

  it('advance / undo (60 s window) / stale taps / cancel', async () => {
    const api = await signedIn();
    const [o] = ordersForTab(await api.fetchBoard(today), 'new', today);
    expect(await api.advance(o!.id, 'received')).toBe('preparing');
    expect(await code(api.advance(o!.id, 'received'))).toBe('stale_status');
    expect(await api.undoAdvance(o!.id, 'preparing')).toBe('received');
    await api.advance(o!.id, 'received');
    now += 61_000;
    expect(await code(api.undoAdvance(o!.id, 'preparing'))).toBe('stale_status');
    expect(await api.cancel(o!.id)).toEqual({ refund_required: true });
    expect(await code(api.cancel(o!.id))).toBe('invalid_transition');
  });

  it('events are missed while disconnected, but a refetch shows everything', async () => {
    vi.useFakeTimers();
    const api = await signedIn();
    const changes: number[] = [];
    const states: string[] = [];
    api.subscribe({ onChange: () => changes.push(1), onStatus: (s) => states.push(s) });
    await vi.advanceTimersByTimeAsync(100);
    api.controls.disconnect();
    const missed = await api.controls.simulateOnlineOrder();
    expect(changes).toEqual([]);
    api.controls.reconnect();
    await vi.advanceTimersByTimeAsync(500);
    expect(states).toEqual(['connecting', 'live', 'offline', 'connecting', 'live']);
    expect((await api.fetchBoard(today)).some((o) => o.id === missed.id)).toBe(true);
    await api.controls.simulateOnlineOrder();
    expect(changes).toEqual([1]);
  });

  it('stats mirror get_today_stats rules', async () => {
    const api = await signedIn();
    const s = await api.getStats(null);
    const orders = (await api.fetchOrdersForDate(today)).filter((o) => o.status !== 'cancelled');
    expect(s.order_count).toBe(orders.length);
    expect(s.gross_sen).toBe(orders.reduce((n, o) => n + o.total_sen, 0));
    expect(s.online_sen + s.cash_sen).toBe(s.gross_sen);
    expect(s.tng_sen + s.duitnow_sen).toBe(s.online_sen);
    expect(s.cancelled_count).toBe(1);
    expect(s.cash_pending_count).toBe(1);
    expect(Number.isInteger(s.avg_sen)).toBe(true);
    expect(s.by_hour.reduce((n, h) => n + h.sales_sen, 0)).toBe(s.gross_sen);
    // ties broken by name, like the SQL (order by q desc, name)
    expect(s.top_items.slice(0, 2)).toEqual([
      { name: 'Kaya Butter Toast', qty: 4 },
      { name: 'Latte', qty: 4 }
    ]);
  });
});
