import { beforeEach, describe, expect, it } from 'vitest';
import { businessDate } from '#lib/staff/format.ts';
import { StaffError } from '#lib/staff/types.ts';
import { createDemoStaffApi } from './staff-demo.ts';

const NOW = Date.parse('2030-03-04T06:00:00Z'); // 14:00 in Kuala Lumpur
let now = NOW;
const today = businessDate(NOW);

async function signedIn() {
  const api = createDemoStaffApi({ now: () => now, latencyMs: 0, storage: null });
  await api.signIn('owner@example.com', 'pw');
  return api;
}
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => (e instanceof StaffError ? e.code : 'other')
  );
const byName = async (api: Awaited<ReturnType<typeof signedIn>>, name: string) =>
  (await api.fetchBoard(today)).find((o) => o.pickup_name === name)!;

beforeEach(() => {
  now = NOW;
});

describe('demo: refunds', () => {
  it('cancelling a collected online order records money owed; Refunded has a 60 s undo', async () => {
    const api = await signedIn();
    const farah = await byName(api, 'Farah');
    expect(await api.cancel(farah.id)).toEqual({ refund_required: true });
    expect(await api.listRefundsOwed()).toEqual([
      expect.objectContaining({ order_id: farah.id, refund_sen: farah.total_sen })
    ]);
    expect((await api.getStats(today)).refund_owed_sen).toBe(farah.total_sen);
    await api.markRefundDone(farah.id);
    expect(await api.listRefundsOwed()).toEqual([]);
    expect((await api.getStats(today)).refunded_sen).toBe(farah.total_sen);
    await api.undoMarkRefundDone(farah.id);
    expect(await api.listRefundsOwed()).toHaveLength(1);
    await api.markRefundDone(farah.id);
    now += 61_000;
    expect(await code(api.undoMarkRefundDone(farah.id))).toBe('stale_status');
  });

  it('cancelling unpaid cash owes nothing', async () => {
    const api = await signedIn();
    const walkIn = await byName(api, 'Walk-in');
    expect(await api.cancel(walkIn.id)).toEqual({ refund_required: false });
    expect(await api.listRefundsOwed()).toEqual([]);
  });
});

describe('demo: payments', () => {
  it('lists unpaid online orders and checking one puts a paid one on the board', async () => {
    const api = await signedIn();
    api.controls.simulatePaymentProblem();
    const [u] = await api.listUnpaidOrders();
    expect(u).toMatchObject({ status: 'awaiting_payment', last_checked_at: null });
    expect(u!.items.length).toBeGreaterThan(0);
    expect(await api.reconcilePayments(u!.order_id)).toEqual({
      checked: 1,
      paid: 0,
      state: 'unpaid'
    });
    api.controls.payUnpaidOrder(u!.order_id);
    now += 11_000;
    expect(await api.reconcilePayments(u!.order_id)).toEqual({
      checked: 1,
      paid: 1,
      state: 'paid'
    });
    expect((await api.fetchBoard(today)).some((o) => o.id === u!.order_id)).toBe(true);
    expect(await api.listUnpaidOrders()).toEqual([]);
  });

  it('lists payment problems until resolved', async () => {
    const api = await signedIn();
    api.controls.simulatePaymentProblem();
    const [issue] = await api.listPaymentIssues();
    expect(issue!.kind).toBe('paid_twice');
    await api.resolvePaymentIssue(issue!.id);
    expect(await api.listPaymentIssues()).toEqual([]);
  });
});

describe('demo: menu and shop editing', () => {
  it('adds and edits an item, hides it, and keeps sold-out / featured', async () => {
    const api = await signedIn();
    const draft = {
      category_id: 'coffee',
      name: 'Test Brew',
      description: 'New',
      price_sen: 950,
      allergens: null,
      active: true,
      has_temp: false,
      iced_only: false,
      has_size: false,
      has_sugar: true,
      has_extras: false
    };
    const id = await api.saveMenuItem(draft);
    await api.setSoldOut(id, true);
    await api.saveMenuItem({ ...draft, id, price_sen: 1000, active: false });
    const item = (await api.fetchMenu()).items.find((i) => i.id === id)!;
    expect(item).toMatchObject({ price_sen: 1000, active: false, sold_out: true });
    expect(await code(api.saveMenuItem({ ...draft, price_sen: 0 }))).toBe('invalid_menu_item');
    expect(await code(api.saveMenuItem({ ...draft, name: '  ' }))).toBe('invalid_menu_item');
  });

  it("saves an extra's price and allergens, and the shop settings", async () => {
    const api = await signedIn();
    await api.saveOptionPrice('oat_milk', 250, 'Oats (gluten)', true);
    await api.saveShopSettings({
      business_name: 'Kopi Truck',
      online_hours: { '1': { open: '08:00', close: '14:00' } }
    });
    const menu = await api.fetchMenu();
    expect(menu.options.find((o) => o.code === 'oat_milk')).toMatchObject({
      price_sen: 250,
      allergens: 'Oats (gluten)'
    });
    expect(menu.businessName).toBe('Kopi Truck');
    expect(menu.shop?.online_hours).toEqual({ '1': { open: '08:00', close: '14:00' } });
    expect(
      await code(api.saveShopSettings({ online_hours: { '1': { open: '15:00', close: '14:00' } } }))
    ).toBe('invalid_settings');
  });
});

describe('demo: cash and end of day', () => {
  it('a retried cash order is the same order', async () => {
    const api = await signedIn();
    const input = {
      lines: [{ item_id: 'latte', qty: 1 }],
      pickupName: 'Ana',
      note: null,
      cashReceived: true,
      requestId: '11111111-1111-4111-8111-111111111111'
    };
    const a = await api.createCashOrder(input);
    const b = await api.createCashOrder(input);
    expect(b).toEqual(a);
    expect(await code(api.createCashOrder({ ...input, pickupName: 'Bo' }))).toBe('invalid_cart');
    expect((await api.fetchBoard(today)).filter((o) => o.pickup_name === 'Ana')).toHaveLength(1);
  });

  it('keeps an unpaid cash order from an earlier day until it is marked paid', async () => {
    const api = await signedIn();
    const walkIn = await byName(api, 'Walk-in');
    for (let i = 0; i < 3; i++) await api.advance(walkIn.id, (await byName(api, 'Walk-in')).status);
    const tomorrow = businessDate(NOW + 86_400_000);
    // the demo reseeds on a new day, so ask for "tomorrow" without moving the clock
    const later = await api.fetchBoard(tomorrow);
    expect(later.some((o) => o.id === walkIn.id)).toBe(true);
  });

  it('splits received and unpaid cash', async () => {
    const api = await signedIn();
    const s = await api.getStats(today);
    expect(s.cash_received_sen + s.cash_pending_sen).toBe(s.cash_sen);
  });
});

describe('demo: offline', () => {
  it('writes fail while disconnected and change nothing', async () => {
    const api = await signedIn();
    const hafiz = await byName(api, 'Hafiz');
    api.controls.disconnect();
    expect(await code(api.advance(hafiz.id, 'received'))).toBe('network');
    expect(await code(api.setOnlinePaused(true))).toBe('network');
    api.controls.reconnect();
    await new Promise((r) => setTimeout(r, 450));
    expect((await byName(api, 'Hafiz')).status).toBe('received');
  });
});
