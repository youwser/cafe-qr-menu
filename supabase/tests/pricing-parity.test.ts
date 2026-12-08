/**
 * The DB (private.price_lines) is the pricing authority; _shared/pricing.ts mirrors it
 * for the UI. This test feeds thousands of random — mostly invalid — carts to both and
 * requires identical results (priced lines + total, or the same error code).
 */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  buildCatalog,
  priceLines,
  type PricingCatalog,
  type PricingItem,
  type PricingOption
} from '../functions/_shared/pricing.ts';
import { OrderError } from '../functions/_shared/validation.ts';
import { asAdmin, pool, resetDb } from './helpers/db.ts';

// Small deterministic PRNG so failures are reproducible.
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let catalog: PricingCatalog;
let itemIds: string[];

beforeAll(async () => {
  await resetDb();
  // Make the data more interesting: inactive item, inactive category, sold-out item,
  // inactive extra.
  await asAdmin(`update public.menu_items set active = false where id = 'mocha'`);
  await asAdmin(`update public.categories set active = false where id = 'special'`);
  await asAdmin(`update public.menu_items set sold_out = true where id in ('latte', 'kaya')`);
  await asAdmin(`update public.option_prices set active = false where code = 'hazelnut'`);

  const items = await asAdmin<PricingItem>(
    `select id, category_id, name, price_sen, has_temp, iced_only, has_size, has_sugar, has_extras, sold_out, active
       from public.menu_items`
  );
  const options = await asAdmin<PricingOption>(
    `select code, kind, price_sen, sort, active from public.option_prices`
  );
  const cats = await asAdmin<{ id: string; active: boolean }>(
    `select id, active from public.categories`
  );
  catalog = buildCatalog(items, options, cats);

  await asAdmin(`
    create schema if not exists test_support;
    create or replace function test_support.try_price(p_lines jsonb, p_allow boolean) returns jsonb
    language plpgsql as $$
    begin
      return jsonb_build_object('ok', true, 'value', private.price_lines(p_lines, p_allow));
    exception when others then
      if sqlerrm is null then raise; end if;
      return jsonb_build_object('ok', false, 'code', sqlerrm);
    end $$;
  `);
  itemIds = items.map((i) => i.id);
});

type Outcome = { ok: true; value: unknown } | { ok: false; code: string };

function tsPrice(lines: unknown, allowSoldOut: boolean): Outcome {
  try {
    return { ok: true, value: priceLines(lines, catalog, { allowSoldOut }) };
  } catch (e) {
    if (e instanceof OrderError) return { ok: false, code: e.code };
    throw e;
  }
}

/** Price many carts in ONE round-trip via a test-only wrapper that catches order errors. */
async function sqlPriceBatch(
  cases: { cart: unknown; allowSoldOut: boolean }[]
): Promise<Outcome[]> {
  const r = await pool.query(
    `select test_support.try_price(c -> 'cart', (c ->> 'allow')::boolean) as r
       from jsonb_array_elements($1::jsonb) with ordinality as t(c, i) order by i`,
    [JSON.stringify(cases.map((c) => ({ cart: c.cart ?? null, allow: c.allowSoldOut })))]
  );
  return r.rows.map((row) => row.r as Outcome);
}

function randomCart(rnd: () => number): unknown {
  const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)]!;
  const maybe = (p: number) => rnd() < p;

  if (maybe(0.01)) return pick([null, {}, 'latte', 42, []]);
  const n = maybe(0.03) ? pick([0, 30, 31, 35]) : 1 + Math.floor(rnd() * 4);

  const notes = [
    undefined,
    null,
    '',
    '   ',
    'Less ice please',
    'a'.repeat(80),
    'a'.repeat(81),
    ` ${'b'.repeat(80)} `,
    `x\u0000y`.replace('\u0000', '\u0001'),
    'tab\there   and   spaces',
    '😀'.repeat(80),
    '😀'.repeat(81),
    '少冰，谢谢',
    123,
    true
  ];

  return Array.from({ length: n }, () => {
    if (maybe(0.01)) return pick([null, 'x', 1, [1]]);
    const line: Record<string, unknown> = {
      item_id: maybe(0.03) ? pick(['nope', '', 7, null, 'LATTE']) : pick(itemIds),
      qty: maybe(0.1) ? pick([0, -1, 21, 2.5, '2', null, 1e7, 20]) : 1 + Math.floor(rnd() * 3)
    };
    if (maybe(0.02)) line.price_sen = 1; // clients must not send prices
    const item = typeof line.item_id === 'string' ? catalog.items.get(line.item_id) : undefined;
    if (item && maybe(0.6)) {
      // Well-formed options that respect the item's flags (happy path).
      const opts: Record<string, unknown> = {};
      if (item.has_temp && maybe(0.7)) opts.temp = pick(['hot', 'iced']);
      if (item.has_size && maybe(0.7)) opts.size = pick(['regular', 'large']);
      if (item.has_sugar && maybe(0.7)) opts.sugar = pick([100, 50, 0]);
      if (item.has_extras && maybe(0.6)) {
        opts.extras = [
          ...new Set(
            Array.from({ length: Math.floor(rnd() * 4) }, () =>
              pick(['extra_shot', 'oat_milk', 'vanilla'])
            )
          )
        ];
      }
      line.options = opts;
    } else if (maybe(0.7)) {
      const opts: Record<string, unknown> = {};
      if (maybe(0.5)) opts.temp = maybe(0.9) ? pick(['hot', 'iced']) : pick(['warm', 1, null]);
      if (maybe(0.5)) opts.size = maybe(0.9) ? pick(['regular', 'large']) : pick(['small', true]);
      if (maybe(0.4)) opts.sugar = maybe(0.9) ? pick([100, 50, 0]) : pick([25, '50', null]);
      if (maybe(0.4)) {
        opts.extras = maybe(0.9)
          ? Array.from({ length: Math.floor(rnd() * 3) }, () =>
              pick(['extra_shot', 'oat_milk', 'vanilla', 'hazelnut', 'extra_shot'])
            )
          : pick(['vanilla', [1], ['gold_leaf'], Array(11).fill('vanilla')]);
      }
      if (maybe(0.02)) opts.bogus = 1;
      line.options = maybe(0.02) ? pick([null, [], 'iced']) : opts;
    }
    if (maybe(0.3)) line.note = pick(notes);
    return line;
  });
}

describe('TS pricing mirrors SQL private.price_lines', () => {
  it('matches on 3000 random carts', async () => {
    const rnd = mulberry32(20261208);
    const cases = Array.from({ length: 3000 }, () => ({
      cart: randomCart(rnd),
      allowSoldOut: rnd() < 0.2
    }));
    const sql = await sqlPriceBatch(cases);
    let okCount = 0;
    const codes = new Set<string>();
    cases.forEach(({ cart, allowSoldOut }, i) => {
      const ts = tsPrice(cart, allowSoldOut);
      expect(ts, `cart #${i}: ${JSON.stringify(cart)}`).toEqual(sql[i]);
      if (ts.ok) okCount++;
      else codes.add(ts.code);
    });
    // Every pricing error path was exercised at least once.
    expect([...codes].sort()).toEqual([
      'empty_cart',
      'invalid_cart',
      'invalid_line',
      'invalid_note',
      'invalid_option',
      'invalid_qty',
      'item_sold_out',
      'item_unavailable',
      'too_many_lines',
      'unknown_item'
    ]);
    // Make sure the generator exercised the happy path, not just errors.
    expect(okCount).toBeGreaterThan(500);
  });

  it('known prices (sen)', () => {
    const total = (lines: unknown) =>
      (priceLines(lines, catalog) as { total_sen: number }).total_sen;
    expect(total([{ item_id: 'americano', qty: 1 }])).toBe(900);
    expect(total([{ item_id: 'americano', qty: 1, options: { temp: 'iced' } }])).toBe(1000);
    expect(
      total([{ item_id: 'americano', qty: 2, options: { temp: 'iced', size: 'large' } }])
    ).toBe(2400);
    expect(total([{ item_id: 'kopipeng', qty: 3 }])).toBe(1950); // RM 6.50 iced-only, no surcharge
    expect(
      total([
        {
          item_id: 'cappuccino',
          qty: 1,
          options: { extras: ['extra_shot', 'oat_milk', 'vanilla'] }
        }
      ])
    ).toBe(1100 + 200 + 200 + 150);
  });
});
