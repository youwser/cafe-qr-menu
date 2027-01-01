/**
 * Row Level Security and privilege tests, run as the real API roles.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ANON,
  LATTE_LINE,
  OWNER,
  SERVICE,
  STRANGER,
  STRANGER_ID,
  asAdmin,
  asRole,
  errorOf,
  resetDb,
  rpc
} from './helpers/db.ts';

async function createOnline(): Promise<{
  order_id: string;
  public_token: string;
  total_sen: number;
}> {
  return rpc(SERVICE, 'create_online_order', {
    p_lines: [LATTE_LINE],
    p_pickup_name: 'Aisyah',
    p_note: null,
    p_method: 'tng',
    p_gateway: 'mock',
    p_rate_key: null
  });
}

async function payOnline(
  order: { order_id: string; total_sen: number },
  ref = `mock_${order.order_id.replace(/-/g, '')}`
) {
  await rpc(SERVICE, 'attach_payment_ref', { p_order_id: order.order_id, p_gateway_ref: ref });
  return rpc<{ outcome: string }>(SERVICE, 'apply_payment_event', {
    p_provider: 'mock',
    p_event_id: `evt_${ref}`,
    p_event_type: 'payment.paid',
    p_gateway_ref: ref,
    p_amount_sen: order.total_sen,
    p_currency: 'MYR',
    p_raw: {}
  });
}

beforeEach(resetDb);

describe('structural guarantees', () => {
  it('RLS is enabled on every table in public and private', async () => {
    const rows = await asAdmin<{ tbl: string }>(`
      select n.nspname || '.' || c.relname as tbl
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where c.relkind in ('r', 'p') and n.nspname in ('public', 'private')
         and not c.relrowsecurity
    `);
    expect(rows.map((r) => r.tbl)).toEqual([]);
  });

  it('anon can execute only the two status RPCs among our functions', async () => {
    const rows = await asAdmin<{ fn: string }>(`
      select n.nspname || '.' || p.proname as fn
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private')
         and has_function_privilege('anon', p.oid, 'execute')
       order by 1
    `);
    expect(rows.map((r) => r.fn)).toEqual([
      'public.get_order_status',
      'public.get_order_status_by_return_ref' // RT-04: status, number, total only
    ]);
  });

  it('authenticated can execute only the status + owner RPCs', async () => {
    const rows = await asAdmin<{ fn: string }>(`
      select p.proname as fn
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private')
         and has_function_privilege('authenticated', p.oid, 'execute')
       order by 1
    `);
    expect(rows.map((r) => r.fn)).toEqual([
      'advance_order',
      'cancel_order',
      'create_cash_order',
      'get_order_status',
      'get_order_status_by_return_ref',
      'get_today_stats',
      'list_payment_issues',
      'list_refunds_owed',
      'list_unpaid_orders',
      'mark_cash_paid',
      'mark_refund_done',
      'refund_order_item',
      'resolve_payment_issue',
      'save_menu_item',
      'save_option_price',
      'save_shop_settings',
      'set_item_featured',
      'set_item_sold_out',
      'set_online_paused',
      'undo_advance_order',
      'undo_mark_cash_paid',
      'undo_mark_refund_done'
    ]);
  });

  it('every SECURITY DEFINER function pins search_path', async () => {
    const rows = await asAdmin<{ fn: string }>(`
      select p.proname as fn
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private') and p.prosecdef
         and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
    `);
    expect(rows).toEqual([]);
  });

  it('menu_items.image_url only accepts https URLs up to 500 characters', async () => {
    for (const bad of [
      'http://img.example/a.jpg',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'https://img.example/a b.jpg',
      `https://img.example/${'a'.repeat(500)}.jpg`
    ]) {
      const err = await errorOf(
        asAdmin(`update public.menu_items set image_url = $1 where id = 'latte'`, [bad])
      );
      expect(err?.code, bad).toBe('23514'); // check_violation
    }
    await asAdmin(
      `update public.menu_items set image_url = 'https://abc.supabase.co/storage/v1/object/public/menu/latte.webp' where id = 'latte'`
    );
  });

  it('no money column uses a floating point or numeric type', async () => {
    const rows = await asAdmin<{ col: string }>(`
      select table_schema || '.' || table_name || '.' || column_name as col
        from information_schema.columns
       where table_schema in ('public', 'private')
         and (column_name like '%sen%' or column_name like '%price%' or column_name like '%total%' or column_name like '%amount%')
         and data_type not in ('integer', 'bigint', 'smallint')
    `);
    expect(rows).toEqual([]);
  });
});

describe('anon (customer)', () => {
  it('can read active menu, categories, option prices and settings', async () => {
    const r = await asRole(ANON, async (c) => ({
      items: (await c.query('select id, price_sen, sold_out from public.menu_items')).rowCount,
      cats: (await c.query('select id from public.categories')).rowCount,
      opts: (await c.query('select code, price_sen from public.option_prices')).rowCount,
      settings: (
        await c.query('select business_name, online_paused, timezone from public.settings')
      ).rows
    }));
    expect(r.items).toBe(41);
    expect(r.cats).toBe(6);
    expect(r.opts).toBe(6);
    expect(r.settings).toEqual([
      {
        business_name: 'Kopi Kinari (placeholder)',
        online_paused: false,
        timezone: 'Asia/Kuala_Lumpur'
      }
    ]);
  });

  it('cannot see inactive menu items or categories', async () => {
    await asAdmin(`update public.menu_items set active = false where id = 'latte'`);
    await asAdmin(`update public.categories set active = false where id = 'addon'`);
    const ids = await asRole(ANON, async (c) => ({
      items: (await c.query(`select id from public.menu_items where id = 'latte'`)).rowCount,
      cats: (await c.query(`select id from public.categories where id = 'addon'`)).rowCount
    }));
    expect(ids).toEqual({ items: 0, cats: 0 });
  });

  it('can read menu_items.image_url, which the seed leaves empty', async () => {
    const rows = await asRole(
      ANON,
      async (c) =>
        (await c.query<{ image_url: string | null }>('select image_url from public.menu_items'))
          .rows
    );
    expect(rows).toHaveLength(41);
    expect(rows.every((r) => r.image_url === null)).toBe(true);
  });

  it('cannot set an item picture directly', async () => {
    const err = await errorOf(
      asRole(ANON, (c) =>
        c.query(`update public.menu_items set image_url = 'https://x.example/a.jpg'`)
      )
    );
    expect(err?.code).toBe('42501');
  });

  it.each(['orders', 'order_items', 'payment_events'])('cannot select public.%s', async (table) => {
    const err = await errorOf(asRole(ANON, (c) => c.query(`select * from public.${table}`)));
    expect(err?.code).toBe('42501'); // insufficient_privilege
  });

  it('cannot insert orders or update the menu directly', async () => {
    const ins = await errorOf(
      asRole(ANON, (c) =>
        c.query(`insert into public.orders (payment_method, gateway, total_sen, pickup_name, expires_at)
                 values ('tng', 'mock', 1, 'x', now())`)
      )
    );
    expect(ins?.code).toBe('42501');
    const upd = await errorOf(
      asRole(ANON, (c) => c.query(`update public.menu_items set price_sen = 1`))
    );
    expect(upd?.code).toBe('42501');
    const upd2 = await errorOf(
      asRole(ANON, (c) => c.query(`update public.settings set online_paused = true`))
    );
    expect(upd2?.code).toBe('42501');
  });

  it('cannot call service-role or owner RPCs, nor private functions', async () => {
    expect((await errorOf(createOnlineAs(ANON)))?.code).toBe('42501');
    expect((await errorOf(rpc(ANON, 'create_cash_order', { p_lines: [LATTE_LINE] })))?.code).toBe(
      '42501'
    );
    expect((await errorOf(rpc(ANON, 'set_online_paused', { p_paused: true })))?.code).toBe('42501');
    const priv = await errorOf(
      asRole(ANON, (c) => c.query(`select private.price_lines('[]'::jsonb)`))
    );
    expect(priv?.code).toBe('42501');
  });

  it('get_order_status returns only the allowed fields for the right token', async () => {
    const order = await createOnline();
    const status = await rpc<Record<string, unknown>>(ANON, 'get_order_status', {
      p_token: order.public_token
    });
    expect(Object.keys(status).sort()).toEqual([
      'items',
      'method',
      'order_no',
      'pickup_name',
      'status',
      'total_sen'
    ]);
    expect(status).toMatchObject({
      order_no: null,
      status: 'awaiting_payment',
      pickup_name: 'Aisyah',
      total_sen: 1500,
      method: 'tng'
    });
    expect(status.items).toEqual([
      {
        name: 'Latte',
        qty: 1,
        options: { temp: 'iced', size: 'large', sugar: 100 },
        note: null,
        unit_price_sen: 1500,
        line_total_sen: 1500
      }
    ]);
    expect(JSON.stringify(status)).not.toContain(order.order_id);
  });

  it('get_order_status returns null for wrong, malformed or missing tokens', async () => {
    const order = await createOnline();
    const wrong = order.public_token.slice(0, -1) + (order.public_token.endsWith('0') ? '1' : '0');
    for (const token of [
      wrong,
      'abc',
      '',
      order.public_token.toUpperCase(),
      `${order.public_token}' or '1'='1`,
      null
    ]) {
      expect(await rpc(ANON, 'get_order_status', { p_token: token })).toBeNull();
    }
  });

  it('get_order_status reports expired once the payment window has passed', async () => {
    const order = await createOnline();
    await asAdmin(
      `update public.orders set expires_at = now() - interval '1 second' where id = $1`,
      [order.order_id]
    );
    const s = await rpc<{ status: string }>(ANON, 'get_order_status', {
      p_token: order.public_token
    });
    expect(s.status).toBe('expired');
  });
});

function createOnlineAs(claims: typeof ANON) {
  return rpc(claims, 'create_online_order', {
    p_lines: [LATTE_LINE],
    p_pickup_name: 'x',
    p_note: null,
    p_method: 'tng',
    p_gateway: 'mock',
    p_rate_key: null
  });
}

describe('authenticated non-owner', () => {
  it('sees no orders even when paid', async () => {
    const order = await createOnline();
    await payOnline(order);
    const n = await asRole(STRANGER, async (c) => ({
      orders: (await c.query('select * from public.orders')).rowCount,
      items: (await c.query('select * from public.order_items')).rowCount
    }));
    expect(n).toEqual({ orders: 0, items: 0 });
  });

  it('cannot call owner RPCs', async () => {
    const order = await createOnline();
    await payOnline(order);
    const calls: [string, Record<string, unknown>][] = [
      ['advance_order', { p_order_id: order.order_id, p_from: 'received' }],
      ['cancel_order', { p_order_id: order.order_id }],
      ['create_cash_order', { p_lines: [LATTE_LINE] }],
      ['set_item_sold_out', { p_item_id: 'latte', p_sold_out: true }],
      ['set_item_featured', { p_item_id: 'latte', p_featured: false }],
      ['set_online_paused', { p_paused: true }],
      ['get_today_stats', {}],
      ['mark_cash_paid', { p_order_id: order.order_id }],
      ['undo_advance_order', { p_order_id: order.order_id, p_from: 'preparing' }],
      ['undo_mark_cash_paid', { p_order_id: order.order_id }]
    ];
    for (const [fn, args] of calls) {
      const err = await errorOf(rpc(STRANGER, fn, args));
      expect(err, fn).toMatchObject({ code: '42501', message: 'forbidden' });
    }
  });

  it('cannot become owner via user_metadata', async () => {
    const sneaky = {
      role: 'authenticated' as const,
      sub: STRANGER_ID,
      user_metadata: { role: 'owner' }
    };
    const err = await errorOf(rpc(sneaky, 'set_online_paused', { p_paused: true }));
    expect(err?.message).toBe('forbidden');
  });

  it('cannot call service-role RPCs', async () => {
    expect((await errorOf(createOnlineAs(STRANGER as never)))?.code).toBe('42501');
  });
  it('can read item pictures like any other menu column', async () => {
    await asAdmin(
      `update public.menu_items set image_url = 'https://img.example/latte.webp' where id = 'latte'`
    );
    const [row] = await asRole(
      STRANGER,
      async (c) =>
        (
          await c.query<{ image_url: string | null }>(
            `select image_url from public.menu_items where id = 'latte'`
          )
        ).rows
    );
    expect(row?.image_url).toBe('https://img.example/latte.webp');
  });
});

describe('owner', () => {
  it('sees paid orders and their items, never awaiting_payment or expired ones', async () => {
    const paid = await createOnline();
    await payOnline(paid);
    await createOnline(); // stays awaiting_payment
    const expired = await createOnline();
    await asAdmin(`update public.orders set status = 'expired' where id = $1`, [expired.order_id]);

    const r = await asRole(OWNER, async (c) => ({
      orders: (await c.query('select id, status, order_no from public.orders')).rows,
      items: (await c.query('select order_id from public.order_items')).rows
    }));
    expect(r.orders).toEqual([{ id: paid.order_id, status: 'received', order_no: 'A001' }]);
    expect(r.items).toEqual([{ order_id: paid.order_id }]);
  });

  it('still cannot read payment_events or write tables directly', async () => {
    expect(
      (await errorOf(asRole(OWNER, (c) => c.query('select * from public.payment_events'))))?.code
    ).toBe('42501');
    expect(
      (await errorOf(asRole(OWNER, (c) => c.query(`update public.orders set total_sen = 1`))))?.code
    ).toBe('42501');
    expect(
      (await errorOf(asRole(OWNER, (c) => c.query(`update public.menu_items set price_sen = 1`))))
        ?.code
    ).toBe('42501');
  });

  it('can toggle sold out and pause online orders via RPCs', async () => {
    await rpc(OWNER, 'set_item_sold_out', { p_item_id: 'latte', p_sold_out: true });
    await rpc(OWNER, 'set_online_paused', { p_paused: true });
    const [item] = await asAdmin<{ sold_out: boolean }>(
      `select sold_out from public.menu_items where id = 'latte'`
    );
    const [s] = await asAdmin<{ online_paused: boolean }>(
      `select online_paused from public.settings`
    );
    expect(item?.sold_out).toBe(true);
    expect(s?.online_paused).toBe(true);
  });

  it('can see inactive menu items (for the menu manager)', async () => {
    await asAdmin(`update public.menu_items set active = false where id = 'latte'`);
    const n = await asRole(
      OWNER,
      async (c) => (await c.query(`select id from public.menu_items where id = 'latte'`)).rowCount
    );
    expect(n).toBe(1);
  });

  it('reads item pictures but cannot change them directly', async () => {
    await asAdmin(
      `update public.menu_items set image_url = 'https://img.example/latte.webp' where id = 'latte'`
    );
    const r = await asRole(OWNER, async (c) => ({
      img: (await c.query(`select image_url from public.menu_items where id = 'latte'`)).rows
    }));
    expect(r.img).toEqual([{ image_url: 'https://img.example/latte.webp' }]);
    const err = await errorOf(
      asRole(OWNER, (c) => c.query(`update public.menu_items set image_url = null`))
    );
    expect(err?.code).toBe('42501');
  });
});
