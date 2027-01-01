import { describe, expect, it } from 'vitest';
import {
  CART_TTL_MS,
  checkoutSignature,
  parseDraft,
  parseRecentOrders,
  pillOrder,
  reusableOrder,
  upsertRecent,
  type RecentOrder
} from './persist.ts';

const NOW = 1_900_000_000_000;
const tok = (c: string) => c.repeat(48);
const rec = (p: Partial<RecentOrder>): RecentOrder => ({
  token: tok('a'),
  createdAt: NOW,
  expiresAt: new Date(NOW + 10 * 60_000).toISOString(),
  redirectUrl: '/pay/mock/x',
  method: 'tng',
  totalSen: 800,
  signature: 's',
  orderNo: null,
  status: 'awaiting_payment',
  ...p
});

describe('cart draft', () => {
  it('keeps valid lines and fields, drops junk', () => {
    const d = parseDraft(
      {
        v: 1,
        savedAt: NOW,
        pickupName: 'Siti',
        note: 'x',
        method: 'duitnow',
        lines: [
          { item_id: 'latte', qty: 2, options: { temp: 'iced', sugar: 50, bogus: 1 }, note: 'n' },
          { item_id: 'latte', qty: 0 },
          { item_id: 'latte', qty: 21 },
          { qty: 1 },
          'nope',
          { item_id: 'kaya', qty: 1, options: { temp: 'warm', extras: [1] } }
        ]
      },
      NOW
    );
    expect(d.lines).toEqual([
      { item_id: 'latte', qty: 2, options: { temp: 'iced', sugar: 50 }, note: 'n' },
      { item_id: 'kaya', qty: 1, options: {}, note: null }
    ]);
    expect(d).toMatchObject({ pickupName: 'Siti', note: 'x', method: 'duitnow' });
  });

  it('forgets an old or malformed draft', () => {
    expect(parseDraft({ v: 1, savedAt: NOW - CART_TTL_MS - 1, lines: [] }, NOW).lines).toEqual([]);
    expect(parseDraft('garbage', NOW).method).toBe('tng');
    expect(parseDraft(null, NOW).lines).toEqual([]);
  });

  it('an old draft drops the lines and note but keeps the name and payment method', () => {
    // a regular coming back the next day should not retype their name
    const old = {
      v: 1,
      savedAt: NOW - CART_TTL_MS - 1,
      lines: [{ item_id: 'latte', qty: 1, options: {}, note: null }],
      pickupName: 'Siti',
      note: 'no ice',
      method: 'duitnow'
    };
    expect(parseDraft(old, NOW)).toMatchObject({
      lines: [],
      note: '',
      pickupName: 'Siti',
      method: 'duitnow'
    });
  });
});

describe('a basket from an earlier visit', () => {
  const draft = (ago: number, more = {}) => ({
    v: 1,
    savedAt: NOW - ago,
    lines: [{ item_id: 'latte', qty: 1, options: {}, note: null }],
    ...more
  });
  const MIN = 60_000;
  it('is used silently within the hour, asked about after it, and stays asked', () => {
    expect(parseDraft(draft(59 * MIN), NOW).old).toBeNull();
    expect(parseDraft(draft(61 * MIN), NOW).old).toBe(NOW - 61 * MIN);
    // something was saved since (a refresh, a typed name): the question is still open
    expect(parseDraft(draft(MIN, { old: 123 }), NOW).old).toBe(123);
    expect(parseDraft(draft(61 * MIN, { lines: [] }), NOW).old).toBeNull();
  });
  it('is dropped on another day, but not at midnight', () => {
    const noon = new Date(2027, 0, 15, 12).getTime();
    const lines = [{ item_id: 'latte', qty: 1, options: {}, note: null }];
    const at = (savedAt: number, now: number) => parseDraft({ v: 1, savedAt, lines }, now).lines;
    expect(at(noon - 11 * 3600_000, noon)).toHaveLength(1);
    expect(at(noon - 14 * 3600_000, noon)).toEqual([]);
    const late = new Date(2027, 0, 15, 23, 50).getTime();
    expect(at(late, late + 20 * MIN)).toHaveLength(1);
    expect(at(late, late + 8 * 3600_000)).toEqual([]);
  });
});

describe('recent orders', () => {
  it('validates tokens, expires after a day, newest first, max 5', () => {
    const list = parseRecentOrders(
      [rec({}), rec({ token: 'short' }), rec({ token: tok('b'), createdAt: NOW - 25 * 3600_000 })],
      NOW
    );
    expect(list.map((r) => r.token)).toEqual([tok('a')]);
    let l: RecentOrder[] = [];
    for (const c of 'abcdefg') l = upsertRecent(l, rec({ token: tok(c) }));
    expect(l.map((r) => r.token[0])).toEqual(['g', 'f', 'e', 'd', 'c']);
    expect(upsertRecent(l, rec({ token: tok('d') }))[0]!.token).toBe(tok('d'));
  });

  it('keeps a valid return ref (RT-04) and drops a malformed one', () => {
    const ref = 'c'.repeat(32);
    expect(parseRecentOrders([rec({ returnRef: ref })], NOW)[0]!.returnRef).toBe(ref);
    expect(parseRecentOrders([rec({ returnRef: 'x' })], NOW)[0]!.returnRef).toBeUndefined();
    expect(parseRecentOrders([rec({})], NOW)[0]!.returnRef).toBeUndefined();
  });

  it('pill shows the newest paid order that is not finished', () => {
    expect(pillOrder([rec({})], NOW)).toBeNull();
    const ready = rec({ token: tok('b'), orderNo: 'A013', status: 'ready' });
    expect(pillOrder([rec({ status: 'collected', orderNo: 'A014' }), ready], NOW)).toBe(ready);
    // yesterday's order is not "your order" today
    expect(pillOrder([{ ...ready, createdAt: NOW - 20 * 3600_000 }], NOW)).toBeNull();
  });

  it('reuses an unpaid order for the identical checkout while it can still be paid', () => {
    const body = {
      lines: [
        { item_id: 'latte', qty: 1, options: { extras: ['vanilla', 'oat_milk'] }, note: null }
      ],
      pickup_name: 'Aiman',
      note: null,
      method: 'tng' as const
    };
    const sig = checkoutSignature(body);
    // extras order does not matter
    expect(
      checkoutSignature({
        ...body,
        lines: [{ ...body.lines[0]!, options: { extras: ['oat_milk', 'vanilla'] } }]
      })
    ).toBe(sig);
    expect(checkoutSignature({ ...body, method: 'duitnow' })).not.toBe(sig);
    const r = rec({ signature: sig });
    expect(reusableOrder([r], sig, NOW)).toBe(r);
    expect(reusableOrder([r], sig, NOW + 9.5 * 60_000)).toBeNull(); // < 1 min left
    expect(reusableOrder([rec({ signature: sig, status: 'received' })], sig, NOW)).toBeNull();
  });
});
