import { describe, expect, it } from 'vitest';
import { ApiError } from '#lib/api/public.ts';
import { createDemoDb } from './db.ts';
import { createDemoCustomerApi } from './customer-demo.ts';
import { createDemoStaffApi } from './staff-demo.ts';

let now = Date.parse('2030-03-04T06:00:00Z');
const setup = () => {
  const db = createDemoDb({ now: () => now, storage: null });
  return {
    db,
    api: createDemoCustomerApi({ db, latencyMs: 0 }),
    staff: createDemoStaffApi({ db, now: () => now, latencyMs: 0, storage: null })
  };
};
const body = {
  lines: [{ item_id: 'latte', qty: 2, options: { temp: 'iced' as const } }],
  pickup_name: '  Aiman ',
  note: null,
  method: 'tng' as const
};
const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return null;
  } catch (e) {
    return e instanceof ApiError ? e.code : String(e);
  }
};

describe('demo customer api', () => {
  it('server-priced unpaid order, numbered only when the mock payment arrives', async () => {
    const { api, staff } = setup();
    const r = await api.createOrder(body);
    expect(r.totalSen).toBe(2 * 1300);
    // RT-04: the (mock) gateway gets the return ref, never the status token
    expect(r.returnRef).toMatch(/^[0-9a-f]{32}$/);
    expect(r.redirectUrl).toBe(
      `/pay/mock/${/mock_[0-9a-f]{32}/.exec(r.redirectUrl)![0]}?return=%2Fr%2F${r.returnRef}`
    );
    expect(r.redirectUrl).not.toContain(r.token);
    expect(await api.getReturnStatus(r.returnRef)).toEqual({
      status: 'awaiting_payment',
      order_no: null,
      total_sen: 2 * 1300
    });
    expect(await api.getReturnStatus('0'.repeat(32))).toBeNull();
    expect(await api.checkPayment({ token: r.token })).toEqual({ state: 'pending' });
    expect(await api.getOrderStatus(r.token)).toMatchObject({
      status: 'awaiting_payment',
      order_no: null,
      pickup_name: 'Aiman'
    });
    const ref = /mock_[0-9a-f]{32}/.exec(r.redirectUrl)![0];
    expect((await api.submitMockPayment(ref, 'failed')).outcome).toBe('ignored');
    expect((await api.submitMockPayment(ref, 'paid')).outcome).toBe('applied');
    expect((await api.submitMockPayment(ref, 'paid')).outcome).toBe('already_paid');
    expect(await api.getOrderStatus(r.token)).toMatchObject({
      status: 'received',
      order_no: 'A013'
    });
    expect(await api.getReturnStatus(r.returnRef)).toEqual({
      status: 'received',
      order_no: 'A013',
      total_sen: 2 * 1300
    });
    expect(await api.checkPayment({ return_ref: r.returnRef })).toEqual({ state: 'paid' });

    // the staff board sees it and can advance it; the customer sees the change
    await staff.signIn('o@x', 'pw');
    const board = await staff.fetchBoard('2030-03-04');
    const o = board.find((x) => x.order_no === 'A013')!;
    await staff.advance(o.id, 'received');
    expect((await api.getOrderStatus(r.token))!.status).toBe('preparing');
    expect(api.controls.advance(r.token)).toBe('ready');
  });

  it('rejects prices, sold-out items, paused ordering; expires unpaid orders', async () => {
    const { api, db } = setup();
    expect(await code(api.createOrder({ ...body, total_sen: 1 } as never))).toBe('invalid_cart');
    expect(await code(api.createOrder({ ...body, lines: [{ item_id: 'almond', qty: 1 }] }))).toBe(
      'item_sold_out'
    );
    db.tx((s) => (s.settings.onlinePaused = true));
    expect(await code(api.createOrder(body))).toBe('online_paused');
    db.tx((s) => (s.settings.onlinePaused = false));
    const r = await api.createOrder(body);
    now += 16 * 60_000;
    expect((await api.getOrderStatus(r.token))!.status).toBe('expired');
    expect(await api.getOrderStatus('f'.repeat(48))).toBeNull();
  });

  it('rate limits create-order like the server (30 per 10 minutes)', async () => {
    const { api } = setup();
    for (let i = 0; i < 30; i++) await api.createOrder(body);
    expect(await code(api.createOrder(body))).toBe('rate_limited');
  });

  it('a retried checkout (same request id) returns the same order (Q9)', async () => {
    const { api, db } = setup();
    const request_id = '3f2b8c1e-6a4d-4f7e-9b0a-1c2d3e4f5a6b';
    const a = await api.createOrder({ ...body, request_id });
    const b = await api.createOrder({ ...body, request_id });
    expect(b.token).toBe(a.token);
    expect(b.redirectUrl).toBe(a.redirectUrl);
    const c = await api.createOrder({
      ...body,
      request_id: 'a3f2b8c1-6a4d-4f7e-9b0a-1c2d3e4f5a6b'
    });
    expect(c.token).not.toBe(a.token);
    expect(db.tx((s) => s.orders.filter((o) => o.status === 'awaiting_payment').length)).toBe(2);
  });

  it('live state: only sold-out flags and the pause switch, cheap to poll (Q8)', async () => {
    const { api, staff } = setup();
    await staff.signIn('o@x', 'pw');
    await staff.setSoldOut('croissant', true);
    await staff.setOnlinePaused(true);
    const live = await api.fetchLiveState();
    expect(live.online_paused).toBe(true);
    expect(live.items.find((i) => i.id === 'croissant')).toEqual({
      id: 'croissant',
      sold_out: true
    });
    expect(Object.keys(live.items[0]!).sort()).toEqual(['id', 'sold_out']);
  });

  it('settings carry the sample business info, labelled as sample (Q7)', async () => {
    const { api } = setup();
    const m = await api.fetchMenu();
    expect(m.settings).toMatchObject({
      payment_gateway: 'Test payment',
      opening_hours: expect.any(String),
      location: expect.any(String),
      location_url: expect.stringMatching(/^https:\/\//),
      contact_phone: expect.stringMatching(/^\+?[0-9 -]+$/)
    });
    // no certificate, so no halal or pork claim anywhere in the sample
    expect(JSON.stringify(m.settings)).not.toMatch(/halal|pork|lard/i);
  });
});
