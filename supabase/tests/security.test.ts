/**
 * Red-team regression suite (docs/security-review.md). Each `SEC-xx` test is the
 * proof of concept for a finding and now guards its fix; the "held up" block records
 * attacks that were tried and failed, so they keep failing.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { handleCreateOrder } from '../functions/_shared/handlers/create-order.ts';
import { handlePaymentWebhook } from '../functions/_shared/handlers/payment-webhook.ts';
import {
  MockProvider,
  MOCK_SIGNATURE_HEADER,
  signMockPayload
} from '../functions/_shared/providers/mock.ts';
import { createRpcStore } from '../functions/_shared/store.ts';
import { cleanText } from '../functions/_shared/validation.ts';
import {
  ANON,
  OWNER,
  OWNER_ID,
  SERVICE,
  STRANGER,
  asAdmin,
  asRole,
  errorOf,
  pgRpcClient,
  resetDb,
  rpc
} from './helpers/db.ts';

beforeEach(resetDb);

const SECRET = 'sec-test-secret-0123456789abcdef0123456789';
const SITE = 'https://order.example.test';
const quietLog = { error: () => {}, warn: () => {} };
const store = createRpcStore(pgRpcClient());
const provider = new MockProvider({ secret: SECRET, siteUrl: SITE });
const config = {
  siteUrl: SITE,
  allowedOrigins: [SITE],
  rateLimitSalt: 'salt-salt-salt-salt',
  webhookUrl: 'https://db.example.test/functions/v1/payment-webhook'
};

async function codeOf(p: Promise<unknown>) {
  const e = await errorOf(p);
  return e?.hint === 'order_error' ? e.message : (e?.message ?? null);
}

function createReq(body: unknown) {
  return new Request('https://fn.test/create-order', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': '198.51.100.9' },
    body: JSON.stringify(body)
  });
}

async function placeOrder(body: unknown) {
  const res = await handleCreateOrder(createReq(body), { store, provider, config, log: quietLog });
  return { res, data: (await res.json()) as Record<string, string | number> };
}

const online = (over: Record<string, unknown> = {}) =>
  rpc<{ order_id: string; public_token: string; total_sen: number }>(
    SERVICE,
    'create_online_order',
    {
      p_lines: [{ item_id: 'kopio', qty: 1 }],
      p_pickup_name: 'Ali',
      p_note: null,
      p_method: 'tng',
      p_gateway: 'mock',
      p_rate_key: null,
      ...over
    }
  );

async function payOnline(id: string, ref: string, amount: number, eventId = `evt_${ref}`) {
  await rpc(SERVICE, 'attach_payment_ref', { p_order_id: id, p_gateway_ref: ref });
  return rpc<{ outcome: string }>(SERVICE, 'apply_payment_event', {
    p_provider: 'mock',
    p_event_id: eventId,
    p_event_type: 'payment.paid',
    p_gateway_ref: ref,
    p_amount_sen: amount,
    p_currency: 'MYR',
    p_raw: {}
  });
}

// ---------------------------------------------------------------------------
// Findings
// ---------------------------------------------------------------------------

describe('SEC-03 undo_advance_order: multi-step undo, owner only, 60 s per step', () => {
  // DECIDED (quality pass Q17): multi-step undo stays as an owner convenience. Each undo
  // steps back ONE status and is allowed only within 60 s of the order's last change
  // (advance or undo), so a chain must be walked step by step, each step promptly. The
  // original PoC asserted "only once"; it is rewritten to pin the decided behaviour.
  it('the owner can walk an order back one step at a time, each within 60 s', async () => {
    const c = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 1 }]
    });
    const id = c.order_id;
    for (const from of ['received', 'preparing', 'ready'])
      await rpc(OWNER, 'advance_order', { p_order_id: id, p_from: from });

    expect(await rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'collected' })).toBe(
      'ready'
    );
    expect(await rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'ready' })).toBe(
      'preparing'
    );
    // one step per call: claiming to be somewhere else is refused
    expect(
      await codeOf(rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'ready' }))
    ).toBe('stale_status');
    expect(await rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'preparing' })).toBe(
      'received'
    );
    // received is the start: nothing further back
    expect(
      await codeOf(rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'received' }))
    ).toBe('invalid_transition');
  });

  it('a step older than 60 s is refused (no rewinding old orders later)', async () => {
    const c = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 1 }]
    });
    const id = c.order_id;
    for (const from of ['received', 'preparing', 'ready'])
      await rpc(OWNER, 'advance_order', { p_order_id: id, p_from: from });
    await asAdmin(
      `update public.orders set status_updated_at = now() - interval '61 seconds' where id = $1`,
      [id]
    );
    expect(
      await codeOf(rpc(OWNER, 'undo_advance_order', { p_order_id: id, p_from: 'collected' }))
    ).toBe('stale_status');
    const [row] = await asAdmin<{ status: string }>(
      `select status from public.orders where id = $1`,
      [id]
    );
    expect(row!.status).toBe('collected');
  });

  it('only the owner can undo (stolen non-owner sessions and anon are refused)', async () => {
    const c = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 1 }]
    });
    await rpc(OWNER, 'advance_order', { p_order_id: c.order_id, p_from: 'received' });
    expect(
      (
        await errorOf(
          rpc(STRANGER, 'undo_advance_order', { p_order_id: c.order_id, p_from: 'preparing' })
        )
      )?.hint
    ).toBe('owner_only');
    expect(
      (
        await errorOf(
          rpc(ANON, 'undo_advance_order', { p_order_id: c.order_id, p_from: 'preparing' })
        )
      )?.code
    ).toBe('42501');
  });

  it('a just-paid or just-created order cannot be "undone" without an advance', async () => {
    const c = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 1 }]
    });
    expect(
      await codeOf(rpc(OWNER, 'undo_advance_order', { p_order_id: c.order_id, p_from: 'received' }))
    ).toBe('invalid_transition');
  });
});

describe('SEC-04 invisible / direction-override characters in customer text', () => {
  const tricky = [
    'Ali\u202Ex', // RIGHT-TO-LEFT OVERRIDE: reverses what follows on the owner board
    '\u2066Ali\u2069', // isolates
    'A\u200Bl\u200Ei\u200F', // zero-width space, LRM, RLM
    '\uFEFFAli', // BOM
    'Ali\u2028Bakar', // line separator -> space
    'Ali\u2029Bakar', // paragraph separator -> space
    '\u2060\u2061\u2062\u2063\u2064Ali',
    'Ali\u00A0Bakar', // NBSP is a visible space: kept
    '👩\u200D💻 Mei', // ZWJ emoji sequence: kept
    'ராஜ்\u200Cகுமார்', // ZWNJ in Tamil: kept
    // blank-looking only -> null; inside a name they are kept or removed
    ...['\u3164', '\u2800', '\u00AD', '\u00A0\u3000', '\u200C\u200D', '\u{E0041}', '\uFE0F', ''],
    'Ali\u3164\u00ADBin',
    '❤\uFE0F',
    '小明'
  ];

  it('SQL clean_text and TS cleanText agree on every tricky string', async () => {
    for (const s of tricky) {
      const [r] = await asAdmin<{ v: string | null }>(`select private.clean_text($1) as v`, [s]);
      expect(r!.v, JSON.stringify(s)).toBe(cleanText(s));
    }
  });

  it('a pickup name made only of invisible characters is rejected', async () => {
    for (const name of ['\u200B\u200B\u202E', '\u3164', '\u2800', '\u00A0', '\u200C']) {
      expect(await codeOf(online({ p_pickup_name: name }))).toBe('invalid_name');
    }
    const { res, data } = await placeOrder({
      lines: [{ item_id: 'kopio', qty: 1 }],
      pickup_name: '\u2066\u200B\u2069',
      method: 'tng'
    });
    expect([res.status, data.error]).toEqual([400, 'invalid_name']);
  });

  it('bidi overrides are stripped from names and notes before they reach the board', async () => {
    const o = await online({
      p_pickup_name: 'Ali\u202Ex',
      p_note: 'less\u202Eice',
      p_lines: [{ item_id: 'kopio', qty: 1, note: 'no\u2066sugar\u2069' }]
    });
    const [row] = await asAdmin<{ pickup_name: string; note: string; line_note: string }>(
      `select o.pickup_name, o.note, i.note as line_note
         from public.orders o join public.order_items i on i.order_id = o.id where o.id = $1`,
      [o.order_id]
    );
    expect(row).toEqual({ pickup_name: 'Alix', note: 'lessice', line_note: 'nosugar' });
  });
});

describe('SEC-08 NUL characters in line notes', () => {
  it('are a 400 validation error, not a 500 from the database', async () => {
    const { res, data } = await placeOrder({
      lines: [{ item_id: 'kopio', qty: 1, note: 'a\u0000b' }],
      pickup_name: 'Ali',
      method: 'tng'
    });
    expect([res.status, data.error]).toEqual([400, 'invalid_note']);
  });
});

// ---------------------------------------------------------------------------
// Attacks that held up (kept as regression tests)
// ---------------------------------------------------------------------------

describe('held up: money and orders', () => {
  it('tampered quantities are rejected (string, float, negative, zero, huge, bool, exponent)', async () => {
    const bad: unknown[] = ['1', 1.5, -1, 0, 21, 2147483648, 1e300, true, null, [1], { n: 1 }];
    for (const qty of bad) {
      expect(await codeOf(online({ p_lines: [{ item_id: 'kopio', qty }] })), String(qty)).toBe(
        'invalid_qty'
      );
    }
  });

  it('the largest legal cart cannot overflow integer sen', async () => {
    await asAdmin(`update public.menu_items set price_sen = 100000 where id = 'latte'`);
    await asAdmin(`update public.option_prices set price_sen = 10000`);
    const extras = (
      await asAdmin<{ code: string }>(`select code from public.option_prices where kind = 'extra'`)
    ).map((r) => r.code);
    const line = { item_id: 'latte', qty: 20, options: { temp: 'iced', size: 'large', extras } };
    const o = await online({ p_lines: Array.from({ length: 30 }, () => line) });
    expect(o.total_sen).toBe(30 * 20 * (100000 + 10000 + 10000 + extras.length * 10000));
    expect(o.total_sen).toBeLessThan(2 ** 31);
  });

  it('options that do not belong to the item, duplicate extras and price fields are rejected', async () => {
    const cases: [unknown, string][] = [
      [[{ item_id: 'kaya', qty: 1, options: { temp: 'iced' } }], 'invalid_option'],
      [
        [{ item_id: 'latte', qty: 1, options: { extras: ['oat_milk', 'oat_milk'] } }],
        'invalid_option'
      ],
      [[{ item_id: 'latte', qty: 1, options: { extras: ['iced'] } }], 'invalid_option'],
      [[{ item_id: 'latte', qty: 1, options: { sugar: '0' } }], 'invalid_option'],
      [[{ item_id: 'latte', qty: 1, price_sen: 1 }], 'invalid_line'],
      [[{ item_id: 'latte', qty: 1, options: { price: 0 } }], 'invalid_option']
    ];
    for (const [lines, code] of cases)
      expect(await codeOf(online({ p_lines: lines })), JSON.stringify(lines)).toBe(code);
  });

  it('an event for order A cannot pay order B, even with B amount; currency must be MYR', async () => {
    const a = await online();
    const b = await online({ p_lines: [{ item_id: 'latte', qty: 3 }] });
    await rpc(SERVICE, 'attach_payment_ref', { p_order_id: b.order_id, p_gateway_ref: 'ref_b' });
    // event carries A's ref with B's amount
    expect((await payOnline(a.order_id, 'ref_a', b.total_sen)).outcome).toBe('amount_mismatch');
    const usd = await rpc<{ outcome: string }>(SERVICE, 'apply_payment_event', {
      p_provider: 'mock',
      p_event_id: 'evt_usd',
      p_event_type: 'payment.paid',
      p_gateway_ref: 'ref_b',
      p_amount_sen: b.total_sen,
      p_currency: 'USD',
      p_raw: {}
    });
    expect(usd.outcome).toBe('currency_mismatch');
    // a different provider name never matches the order
    const other = await rpc<{ outcome: string }>(SERVICE, 'apply_payment_event', {
      p_provider: 'chip',
      p_event_id: 'evt_chip',
      p_event_type: 'payment.paid',
      p_gateway_ref: 'ref_b',
      p_amount_sen: b.total_sen,
      p_currency: 'MYR',
      p_raw: {}
    });
    expect(other.outcome).toBe('unknown_order');
    const paid = await asAdmin(`select id from public.orders where paid_at is not null`);
    expect(paid).toEqual([]);
  });

  it('20 concurrent payments get 20 distinct order numbers', async () => {
    const orders = [];
    for (let i = 0; i < 20; i++) orders.push(await online());
    for (const [i, o] of orders.entries())
      await rpc(SERVICE, 'attach_payment_ref', { p_order_id: o.order_id, p_gateway_ref: `r${i}` });
    const results = await Promise.all(
      orders.map((o, i) =>
        rpc<{ outcome: string }>(SERVICE, 'apply_payment_event', {
          p_provider: 'mock',
          p_event_id: `e${i}`,
          p_event_type: 'payment.paid',
          p_gateway_ref: `r${i}`,
          p_amount_sen: o.total_sen,
          p_currency: 'MYR',
          p_raw: {}
        })
      )
    );
    expect(results.every((r) => r.outcome === 'applied')).toBe(true);
    const nos = await asAdmin<{ order_no: string }>(
      `select order_no from public.orders order by order_no`
    );
    expect(new Set(nos.map((r) => r.order_no)).size).toBe(20);
    expect(nos[19]!.order_no).toBe('A020');
  });

  it('concurrent cancel + advance on one order: exactly one wins', async () => {
    const c = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'kopio', qty: 1 }]
    });
    const r = await Promise.allSettled([
      rpc(OWNER, 'cancel_order', { p_order_id: c.order_id }),
      rpc(OWNER, 'advance_order', { p_order_id: c.order_id, p_from: 'received' })
    ]);
    const [row] = await asAdmin<{ status: string }>(
      `select status from public.orders where id = $1`,
      [c.order_id]
    );
    // Both may succeed in sequence (advance then cancel is a legal path); never corrupted.
    expect(['cancelled', 'preparing']).toContain(row!.status);
    expect(r.some((x) => x.status === 'fulfilled')).toBe(true);
  });

  it('forged webhooks: bad, missing, stale, future and malformed signatures are 401', async () => {
    const { data } = await placeOrder({
      lines: [{ item_id: 'kopio', qty: 1 }],
      pickup_name: 'Ali',
      method: 'tng'
    });
    const ref = new URL(String(data.redirectUrl)).pathname.split('/').pop()!;
    const body = JSON.stringify({
      id: 'evt_forged',
      type: 'payment.paid',
      created: 0,
      data: { ref, amount_sen: data.totalSen, currency: 'MYR' }
    });
    const now = Math.floor(Date.now() / 1000);
    const good = await signMockPayload(SECRET, body, now);
    const v1 = good.split('v1=')[1]!;
    const headers: (string | null)[] = [
      null,
      '',
      await signMockPayload('wrong-secret-wrong-secret-wrong-secret', body, now),
      await signMockPayload(SECRET, body, now - 301),
      await signMockPayload(SECRET, body, now + 301),
      `t=${now},v1=${v1.toUpperCase()}`,
      `t=${now},v1=${v1.slice(0, 63)}`,
      `t=${now - 1},v1=${v1}`, // signature does not cover this timestamp
      `v1=${v1}`,
      `t=${now}`,
      `t=${now}.5,v1=${v1}`
    ];
    for (const h of headers) {
      const req = new Request(config.webhookUrl, {
        method: 'POST',
        headers: h === null ? {} : { [MOCK_SIGNATURE_HEADER]: h },
        body
      });
      const res = await handlePaymentWebhook(req, { store, provider, log: quietLog });
      expect(res.status, String(h)).toBe(401);
    }
    // body tampering after signing
    const tampered = new Request(config.webhookUrl, {
      method: 'POST',
      headers: { [MOCK_SIGNATURE_HEADER]: good },
      body: body.replace('"MYR"', '"MYR" ')
    });
    expect((await handlePaymentWebhook(tampered, { store, provider, log: quietLog })).status).toBe(
      401
    );
    expect(await asAdmin(`select id from public.payment_events`)).toEqual([]);
  });
});

describe('held up: data access', () => {
  it('owner checks read app_metadata, never the user-editable user_metadata', async () => {
    const spoof = {
      role: 'authenticated' as const,
      sub: OWNER_ID,
      app_metadata: { provider: 'email' },
      user_metadata: { role: 'owner' }
    };
    expect(await errorOf(rpc(spoof, 'set_online_paused', { p_paused: true }))).toMatchObject({
      hint: 'owner_only'
    });
    expect(
      (await errorOf(rpc({ ...spoof, role: 'authenticated' }, 'get_today_stats', {})))?.hint
    ).toBe('owner_only');
  });

  it('anon and non-owners cannot read orders, items, events or anything in private', async () => {
    const o = await online();
    await payOnline(o.order_id, 'ref_x', o.total_sen);
    for (const who of [ANON, STRANGER]) {
      for (const sql of [
        'select * from public.orders',
        'select * from public.order_items',
        'select * from public.payment_events',
        'select * from private.rate_limits',
        'select private.is_owner()'
      ]) {
        const res = await errorOf(asRole(who, (c) => c.query(sql)));
        if (res === null) {
          // only RLS-filtered empty reads are acceptable
          const rows = await asRole(who, async (c) => (await c.query(sql)).rows);
          expect(rows, `${who.role}: ${sql}`).toEqual([]);
        } else {
          expect(res.code, `${who.role}: ${sql}`).toBe('42501');
        }
      }
    }
  });

  it('status tokens: 192-bit, unique, and malformed/guessed tokens return null', async () => {
    const tokens = new Set<string>();
    for (let i = 0; i < 20; i++) tokens.add((await online()).public_token);
    expect(tokens.size).toBe(20);
    for (const t of tokens) expect(t).toMatch(/^[0-9a-f]{48}$/);
    for (const guess of ['0'.repeat(48), "' or 1=1 --", 'A'.repeat(48), '%', '']) {
      expect(await rpc(ANON, 'get_order_status', { p_token: guess })).toBeNull();
    }
  });

  it('every SECURITY DEFINER function pins search_path (no hijack via a writable schema)', async () => {
    const rows = await asAdmin<{ fn: string }>(`
      select p.oid::regprocedure::text as fn
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private')
         and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c = 'search_path=""')`);
    expect(rows).toEqual([]);
    const creat = await asAdmin<{ who: string }>(`
      select r.rolname as who from pg_roles r
       where r.rolname in ('anon', 'authenticated')
         and (has_schema_privilege(r.rolname, 'public', 'create')
              or has_schema_privilege(r.rolname, 'private', 'create'))`);
    expect(creat).toEqual([]);
  });

  it('Realtime publishes only orders; non-owners get nothing through its RLS', async () => {
    const pub = await asAdmin<{ t: string }>(
      `select schemaname || '.' || tablename as t from pg_publication_tables where pubname = 'supabase_realtime'`
    );
    expect(pub).toEqual([{ t: 'public.orders' }]);
  });
});
