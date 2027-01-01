/** The owner edits items, option prices and shop details; cash orders are created once. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ANON,
  asAdmin,
  asRole,
  errorOf,
  OWNER,
  pool,
  resetDb,
  rpc,
  STRANGER
} from './helpers/db.ts';

beforeEach(resetDb);

const save = (item: unknown) => rpc<string>(OWNER, 'save_menu_item', { p_item: item });
const item = async (id: string) =>
  (
    await asAdmin<Record<string, unknown>>(`select * from public.menu_items where id = $1`, [id])
  )[0]!;
const settings = async () =>
  (await asAdmin<Record<string, unknown>>(`select * from public.settings`))[0]!;
const err = async (p: Promise<unknown>) => {
  const e = await errorOf(p);
  return e && `${e.hint}:${e.message}`;
};
const INVALID = 'order_error:invalid_menu_item';
const FULL = {
  category_id: 'coffee',
  name: 'Kopi Cham',
  description: 'Kopi and tea.',
  price_sen: 650,
  allergens: 'Milk',
  active: true,
  has_temp: true,
  iced_only: false,
  has_size: true,
  has_sugar: true,
  has_extras: false
};

describe('save_menu_item: new items', () => {
  it('the server makes the id; the item sorts last and can be ordered at its price', async () => {
    const id = await save({ ...FULL, name: '  Kopi \u202E Cham\n' });
    expect(id).toMatch(/^item_[0-9a-f]{16}$/);
    expect(await item(id)).toMatchObject({
      ...FULL,
      name: 'Kopi Cham',
      icon: 'cup',
      sort: 120,
      sold_out: false,
      featured: false,
      i18n: {}
    });
    const o = await rpc<{ total_sen: number }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: id, qty: 2, options: { temp: 'iced' } }]
    });
    expect(o.total_sen).toBe(2 * 750);
    // id null means new as well; optional keys may be left out
    const small = await save({ id: null, category_id: 'tea', name: 'Teh', price_sen: 1 });
    expect(await item(small)).toMatchObject({ description: '', allergens: null, active: true });
  });

  it('refuses anything that is not exactly right, and stores nothing', async () => {
    const bad: [string, unknown][] = [
      ['not an object', []],
      ['null', null],
      ['no name', { category_id: 'tea', price_sen: 100 }],
      ['no price', { category_id: 'tea', name: 'x' }],
      ['unknown key', { ...FULL, sold_out: true }],
      ['unknown key', { ...FULL, i18n: {} }],
      ['category', { ...FULL, category_id: 'nope' }],
      ['category', { ...FULL, category_id: null }],
      ['blank name', { ...FULL, name: ' \u200B ' }],
      ['long name', { ...FULL, name: 'x'.repeat(61) }],
      ['name type', { ...FULL, name: 5 }],
      ['long text', { ...FULL, description: 'x'.repeat(201) }],
      ['text type', { ...FULL, description: ['x'] }],
      ['long allergens', { ...FULL, allergens: 'x'.repeat(121) }],
      ...[0, -1, 12.5, '650', null, true, 100_001, 1e9, 1e20].map((p): [string, unknown] => [
        `price ${p}`,
        { ...FULL, price_sen: p }
      ]),
      ['flag type', { ...FULL, has_size: 'true' }],
      ['flag null', { ...FULL, active: null }],
      ['two temps', { ...FULL, iced_only: true }],
      ['icon', { ...FULL, icon: '<svg>' }],
      ['sort', { ...FULL, sort: -1 }],
      ['sort', { ...FULL, sort: 1.5 }]
    ];
    for (const [why, v] of bad) expect(await err(save(v)), why).toBe(INVALID);
    expect(await asAdmin(`select 1 from public.menu_items`)).toHaveLength(41);
  });
});

describe('save_menu_item: existing items', () => {
  it('changes what is sent, keeps the rest; old orders keep their price', async () => {
    const o = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'latte', qty: 1 }]
    });
    const before = await item('latte');
    expect(await save({ id: 'latte', price_sen: 1350 })).toBe('latte');
    const after = await item('latte');
    expect(after).toEqual({ ...before, price_sen: 1350, updated_at: after.updated_at });
    expect(
      await asAdmin(`select unit_price_sen from public.order_items where order_id = $1`, [
        o.order_id
      ])
    ).toEqual([{ unit_price_sen: 1200 }]);
    expect(await err(save({ id: 'nope', price_sen: 1 }))).toBe('order_error:unknown_item');
    expect(await err(save({ id: 7, price_sen: 1 }))).toBe('order_error:unknown_item');
    await save({ id: 'latte', allergens: ' ', active: false });
    expect(await item('latte')).toMatchObject({ allergens: null, active: false });
  });

  it('translations: kept when the text is the same, dropped for the field that changed', async () => {
    const { i18n, name, description } = (await item('latte')) as {
      i18n: { zh: { name: string; description: string }; ms: { description: string } };
      name: string;
      description: string;
    };
    await save({ id: 'latte', name: ` ${name} `, description, price_sen: 1 });
    expect((await item('latte')).i18n).toEqual(i18n);
    await save({ id: 'latte', name: 'House Latte' });
    expect((await item('latte')).i18n).toEqual({
      zh: { description: i18n.zh.description },
      ms: i18n.ms
    });
    await save({ id: 'latte', description: 'New words.' });
    expect((await item('latte')).i18n).toEqual({});
  });
});

describe('save_option_price', () => {
  const opt = (a: object) =>
    rpc(OWNER, 'save_option_price', {
      p_code: 'oat_milk',
      p_price_sen: 250,
      p_allergens: 'Oats',
      p_active: true,
      ...a
    });

  it('changes price, allergens and availability; pricing follows', async () => {
    await opt({ p_allergens: '  Oats\t(gluten) ' });
    const r = await asRole(ANON, (c) =>
      c.query(`select price_sen, allergens from public.option_prices where code = 'oat_milk'`)
    );
    expect(r.rows).toEqual([{ price_sen: 250, allergens: 'Oats (gluten)' }]);
    const line = { item_id: 'latte', qty: 1, options: { extras: ['oat_milk'] } };
    const cash = () => rpc<{ total_sen: number }>(OWNER, 'create_cash_order', { p_lines: [line] });
    expect((await cash()).total_sen).toBe(1450);
    await opt({ p_active: false, p_allergens: null });
    expect(await err(cash())).toBe('order_error:invalid_option');
    await opt({ p_price_sen: 0 });
  });

  it('refuses a bad price, text or code', async () => {
    for (const bad of [
      { p_price_sen: -1 },
      { p_price_sen: 10_001 },
      { p_price_sen: null },
      { p_allergens: 'x'.repeat(121) },
      { p_active: null },
      { p_code: 'gold' }
    ]) {
      expect(await err(opt(bad)), JSON.stringify(bad)).toBe(INVALID);
    }
  });
});

describe('save_shop_settings', () => {
  const put = (p: unknown) => rpc(OWNER, 'save_shop_settings', { p });
  const HOURS = { open: '08:00', close: '14:00' };

  it('writes only the keys sent, cleaned; null clears; line breaks only in opening hours', async () => {
    const before = await settings();
    await put({
      business_name: ' Kopi  Kinari ',
      opening_hours: 'Tue\u2013Sun 8\u20132 \r\n\n Mon closed\u202E',
      location: 'Lot 5\nJalan Ampang',
      location_url: 'https://maps.example/x',
      contact_phone: '+60 12-345 6789'
    });
    const after = await settings();
    expect(after).toEqual({
      ...before,
      business_name: 'Kopi Kinari',
      opening_hours: 'Tue\u2013Sun 8\u20132\nMon closed',
      location: 'Lot 5 Jalan Ampang',
      location_url: 'https://maps.example/x',
      contact_phone: '+60 12-345 6789',
      updated_at: after.updated_at
    });
    await put({ location: null, contact_phone: ' ' });
    expect(await settings()).toMatchObject({
      location: null,
      contact_phone: null,
      business_name: 'Kopi Kinari'
    });
  });

  it('online_hours: days not sent are closed days; null removes the schedule', async () => {
    await put({ online_hours: { 1: HOURS, 7: null } });
    expect((await settings()).online_hours).toEqual({
      1: HOURS,
      ...{ 2: null, 3: null, 4: null, 5: null, 6: null, 7: null }
    });
    await put({ online_hours: null });
    expect((await settings()).online_hours).toBeNull();
  });

  it('refuses other keys and bad values, and then changes nothing at all', async () => {
    const before = await settings();
    for (const bad of [
      null,
      [],
      '"x"',
      { timezone: 'UTC' },
      { halal_status: 'Halal' },
      { halal_cert_no: '1' },
      { order_prefix: 'B' },
      { online_paused: true },
      { business_name: null },
      { business_name: '' },
      { business_name: 'x'.repeat(81) },
      { business_name: 5 },
      { opening_hours: 'x'.repeat(241) },
      { location: 'x'.repeat(201) },
      { location_url: 'http://maps.example' },
      { location_url: 'javascript:alert(1)' },
      { location_url: 'https://a b' },
      { contact_phone: 'call me' },
      { online_hours: [] },
      { online_hours: 'always' },
      { online_hours: { 0: null } },
      { online_hours: { 1: { open: '14:00', close: '08:00' } } },
      { location: 'fine', nope: 1 }
    ]) {
      expect(await err(put(bad)), JSON.stringify(bad)).toBe('order_error:invalid_settings');
    }
    expect(await settings()).toEqual(before);
  });
});

describe('nobody but the owner, and nobody directly', () => {
  it('direct writes stay refused for everyone, the owner included', async () => {
    for (const who of [ANON, STRANGER, OWNER]) {
      for (const sql of [
        `update public.menu_items set price_sen = 1`,
        `update public.option_prices set allergens = 'x'`,
        `update public.settings set online_hours = null`
      ]) {
        expect((await errorOf(asRole(who, (c) => c.query(sql))))?.code, sql).toBe('42501');
      }
    }
  });
});

describe('create_cash_order with a request id', () => {
  const cash = (a: object = {}) =>
    rpc<{ order_id: string; order_no: string; cash_pending: boolean }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'latte', qty: 1, options: { extras: ['oat_milk'] } }],
      p_pickup_name: 'Lim',
      p_note: null,
      p_cash_received: true,
      ...a
    });
  const REUSED = 'order_error:invalid_cart';

  it('a retry returns the same order, also when the item sold out meanwhile', async () => {
    const id = randomUUID();
    const a = await cash({ p_request_id: id });
    await rpc(OWNER, 'set_item_sold_out', { p_item_id: 'latte', p_sold_out: true });
    expect(await cash({ p_request_id: id, p_pickup_name: ' Lim ' })).toEqual(a);
    expect(await asAdmin(`select 1 from public.orders`)).toHaveLength(1);
  });

  it('20 copies at once: one order, one number, no gap', async () => {
    const id = randomUUID();
    const r = await Promise.all(Array.from({ length: 20 }, () => cash({ p_request_id: id })));
    expect(new Set(r.map((x) => x.order_id)).size).toBe(1);
    expect((await cash({ p_request_id: randomUUID() })).order_no).toBe('A002');
  });

  it('two copies that truly overlap: the second waits and gets the same order', async () => {
    const first = await cash(); // the counter row exists
    const id = randomUUID();
    const c = await pool.connect();
    let both;
    try {
      // hold the order counter, so the first copy is stopped halfway
      await c.query('begin');
      await c.query('select * from private.order_counters for update');
      both = Promise.all([cash({ p_request_id: id }), cash({ p_request_id: id })]);
      await new Promise((r) => setTimeout(r, 300));
    } finally {
      await c.query('commit');
      c.release();
    }
    const [a, b] = await both;
    expect(a).toEqual(b);
    expect([first.order_no, a!.order_no, (await cash()).order_no]).toEqual([
      'A001',
      'A002',
      'A003'
    ]);
  });

  it('an id used for another ticket, or for an online order, is refused', async () => {
    const id = randomUUID();
    await cash({ p_request_id: id });
    for (const other of [
      { p_lines: [{ item_id: 'latte', qty: 1 }] },
      { p_lines: [{ item_id: 'latte', qty: 2, options: { extras: ['oat_milk'] } }] },
      { p_pickup_name: 'Tan' },
      { p_note: 'hot' }
    ]) {
      expect(await err(cash({ p_request_id: id, ...other })), JSON.stringify(other)).toBe(REUSED);
    }
    const online = randomUUID();
    await asAdmin(
      `insert into public.orders (payment_method, gateway, total_sen, pickup_name, expires_at, request_id)
       values ('tng', 'mock', 100, 'x', now(), $1)`,
      [online]
    );
    expect(await err(cash({ p_request_id: online }))).toBe(REUSED);
  });

  it('without an id every call is a new order, as before', async () => {
    expect((await cash()).order_no).toBe('A001');
    expect((await cash()).order_no).toBe('A002');
  });
});

describe('descriptions for a menu that is already there (migration 0700)', () => {
  const SQL = readFileSync(
    resolve(import.meta.dirname, '../migrations/20261228000700_menu_descriptions_ms_zh.sql'),
    'utf8'
  );

  it('gives the old placeholder menu the same text as a fresh seed', async () => {
    const all = () => asAdmin(`select id, i18n from public.menu_items order by id`);
    const opts = () => asAdmin(`select code, allergens from public.option_prices order by code`);
    const fresh = [await all(), await opts()];
    await asAdmin(`
      update public.menu_items
         set i18n = jsonb_build_object('zh', jsonb_build_object('name', i18n -> 'zh' -> 'name'));
      update public.option_prices set allergens = null`);
    await asAdmin(SQL);
    expect([await all(), await opts()]).toEqual(fresh);
  });

  it('leaves everything the owner wrote alone', async () => {
    await asAdmin(`
      update public.menu_items set description = 'Mine', i18n = '{}' where id = 'latte';
      update public.menu_items set i18n = '{"ms": {"description": "Saya"}}' where id = 'mocha';
      update public.option_prices set allergens = 'Checked' where code = 'oat_milk'`);
    await asAdmin(SQL);
    expect((await item('latte')).i18n).toEqual({});
    expect((await item('mocha')).i18n).toMatchObject({ ms: { description: 'Saya' } });
    expect(
      await asAdmin(`select allergens from public.option_prices where code = 'oat_milk'`)
    ).toEqual([{ allergens: 'Checked' }]);
  });
});
