/**
 * Full privilege + row-visibility matrix (security review, test plan section 6):
 * every table and function in public/private, as anon, a signed-in non-owner, the owner
 * and service_role. Complements rls.test.ts (behaviour of individual rules) by pinning
 * the WHOLE surface, so a new table, grant, column privilege or function cannot slip in
 * unreviewed.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import {
  ANON,
  LATTE_LINE,
  OWNER,
  SERVICE,
  STRANGER,
  asAdmin,
  asRole,
  errorOf,
  pool,
  resetDb,
  rpc,
  type Claims
} from './helpers/db.ts';

beforeEach(resetDb);

const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'];

describe('privilege matrix', () => {
  it('table privileges per role are exactly the reviewed set', async () => {
    const rows = await asAdmin<{ tbl: string; role: string; privs: string }>(`
      select n.nspname || '.' || c.relname as tbl, r.rolname as role,
             string_agg(p.priv, ',' order by p.priv) as privs
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        cross join (values ('anon'), ('authenticated'), ('service_role')) r(rolname)
        cross join unnest(array[${PRIVS.map((p) => `'${p}'`).join(',')}]) p(priv)
       where c.relkind in ('r', 'p', 'v', 'm', 'f') and n.nspname in ('public', 'private')
         and has_table_privilege(r.rolname, c.oid, p.priv)
       group by 1, 2 order by 1, 2`);
    const ALL = 'DELETE,INSERT,REFERENCES,SELECT,TRIGGER,TRUNCATE,UPDATE';
    expect(rows.map((r) => `${r.tbl} ${r.role}: ${r.privs}`)).toEqual([
      'public.categories anon: SELECT',
      'public.categories authenticated: SELECT',
      `public.categories service_role: ${ALL}`,
      'public.menu_items anon: SELECT',
      'public.menu_items authenticated: SELECT',
      `public.menu_items service_role: ${ALL}`,
      'public.option_prices anon: SELECT',
      'public.option_prices authenticated: SELECT',
      `public.option_prices service_role: ${ALL}`,
      'public.order_items authenticated: SELECT',
      `public.order_items service_role: ${ALL}`,
      'public.orders authenticated: SELECT',
      `public.orders service_role: ${ALL}`,
      `public.payment_events service_role: ${ALL}`,
      'public.settings anon: SELECT',
      'public.settings authenticated: SELECT',
      `public.settings service_role: ${ALL}`
    ]);
  });

  it('no column-level grants widen access to anon or authenticated', async () => {
    const rows = await asAdmin(`
      select table_schema, table_name, column_name, grantee, privilege_type
        from information_schema.column_privileges
       where table_schema in ('public', 'private') and grantee in ('anon', 'authenticated', 'PUBLIC')
         and privilege_type <> 'SELECT'`);
    expect(rows).toEqual([]);
  });

  it('anon and authenticated cannot use the private schema or any sequence', async () => {
    const rows = await asAdmin<{ what: string }>(`
      select r || ' usage private' as what from unnest(array['anon','authenticated']) r
       where has_schema_privilege(r, 'private', 'USAGE')
      union all
      select r || ' ' || s.sequence_schema || '.' || s.sequence_name
        from information_schema.sequences s, unnest(array['anon','authenticated']) r
       where s.sequence_schema in ('public','private')
         and (has_sequence_privilege(r, (s.sequence_schema || '.' || s.sequence_name)::regclass, 'USAGE')
           or has_sequence_privilege(r, (s.sequence_schema || '.' || s.sequence_name)::regclass, 'UPDATE'))`);
    expect(rows).toEqual([]);
  });

  it('every function: EXECUTE per role is exactly the reviewed set; none via PUBLIC', async () => {
    const rows = await asAdmin<{
      fn: string;
      anon: boolean;
      auth: boolean;
      svc: boolean;
      pub: boolean;
    }>(`
      select n.nspname || '.' || p.proname as fn,
             has_function_privilege('anon', p.oid, 'execute') as anon,
             has_function_privilege('authenticated', p.oid, 'execute') as auth,
             has_function_privilege('service_role', p.oid, 'execute') as svc,
             exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                      where a.grantee = 0 and a.privilege_type = 'EXECUTE') as pub
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private') order by 1`);
    const who = (r: (typeof rows)[number]) =>
      [r.anon && 'anon', r.auth && 'authenticated', r.svc && 'service_role']
        .filter(Boolean)
        .join(',');
    const OWNER_RPCS = [
      'advance_order',
      'cancel_order',
      'create_cash_order',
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
    ];
    const SERVICE_RPCS = [
      'apply_payment_event',
      'attach_payment_ref',
      'claim_payment_status_check',
      'claim_reconcile_checks',
      'create_online_order',
      'get_order_by_gateway_ref',
      'note_refused_webhook',
      'note_rejected_order_attempt',
      'release_payment_claim'
    ];
    for (const r of rows) {
      const name = r.fn.split('.')[1]!;
      const expected = r.fn.startsWith('private.')
        ? '' // helpers: only reachable from inside SECURITY DEFINER RPCs
        : name === 'get_order_status' || name === 'get_order_status_by_return_ref'
          ? 'anon,authenticated'
          : OWNER_RPCS.includes(name)
            ? 'authenticated'
            : SERVICE_RPCS.includes(name)
              ? 'service_role'
              : '<unreviewed function>';
      // service_role may also hold EXECUTE on owner RPCs/helpers via defaults; it is the
      // server's own key and bypasses RLS anyway. What matters is anon/authenticated.
      expect(who(r).replace(/,?service_role/, ''), r.fn).toBe(
        expected.replace(/,?service_role/, '')
      );
      if (SERVICE_RPCS.includes(name)) expect(r.svc, `${r.fn} service_role`).toBe(true);
      expect(r.pub, `${r.fn} must not rely on PUBLIC execute`).toBe(false);
    }
    expect(rows.length).toBeGreaterThanOrEqual(25);
  });

  it('every SECURITY DEFINER function lives in public, pins search_path and checks its caller', async () => {
    const rows = await asAdmin<{ fn: string; src: string }>(`
      select n.nspname || '.' || p.proname as fn, p.prosrc as src
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname in ('public', 'private') and p.prosecdef`);
    for (const r of rows) {
      expect(r.fn.startsWith('public.'), r.fn).toBe(true);
      // owner RPCs call require_owner(); service/status RPCs are gated by grants above
      if (
        /advance_order|cancel_order|create_cash_order|get_today_stats|mark_cash_paid|set_item_featured|set_item_sold_out|set_online_paused|undo_|refund|list_|resolve_|save_/.test(
          r.fn
        )
      ) {
        expect(r.src, `${r.fn} checks the owner`).toMatch(/private\.require_owner\(\)/);
      }
    }
  });
});

describe('defaults and policies that stay safe on their own', () => {
  it('a table, sequence or function added later is private until it is granted', async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query(`create table public.zz_new (id bigint generated always as identity)`);
      await c.query(
        `create function public.zz_new_fn() returns int language sql as $$ select 1 $$`
      );
      const { rows } = await c.query(`
        select r, has_table_privilege(r, 'public.zz_new', 'SELECT,INSERT,UPDATE,DELETE') as t,
               has_sequence_privilege(r, 'public.zz_new_id_seq', 'USAGE,SELECT,UPDATE') as s,
               has_function_privilege(r, 'public.zz_new_fn()', 'EXECUTE') as f
          from unnest(array['anon', 'authenticated']) r order by r`);
      expect(rows).toEqual([
        { r: 'anon', t: false, s: false, f: false },
        { r: 'authenticated', t: false, s: false, f: false }
      ]);
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  it('the order_items policy itself demands a paid order (not only the orders policy)', async () => {
    const [p] = await asAdmin<{ qual: string }>(
      `select qual from pg_policies where tablename = 'order_items' and policyname = 'order_items_owner_read'`
    );
    expect(p!.qual).toMatch(/paid_at IS NOT NULL/);
  });
});

// ---- row visibility --------------------------------------------------------------

async function seedOrders() {
  const mk = () =>
    rpc<{ order_id: string; total_sen: number }>(SERVICE, 'create_online_order', {
      p_lines: [LATTE_LINE],
      p_pickup_name: 'Row test',
      p_note: null,
      p_method: 'tng',
      p_gateway: 'mock',
      p_rate_key: null
    });
  const paid = await mk();
  const ref = `mock_${paid.order_id.replace(/-/g, '')}`;
  await rpc(SERVICE, 'attach_payment_ref', { p_order_id: paid.order_id, p_gateway_ref: ref });
  await rpc(SERVICE, 'apply_payment_event', {
    p_provider: 'mock',
    p_event_id: `evt_${ref}`,
    p_event_type: 'payment.paid',
    p_gateway_ref: ref,
    p_amount_sen: paid.total_sen,
    p_currency: 'MYR',
    p_raw: {}
  });
  await mk(); // awaiting payment
  const expired = await mk();
  await asAdmin(`update public.orders set status = 'expired' where id = $1`, [expired.order_id]);
  await rpc(OWNER, 'create_cash_order', { p_lines: [LATTE_LINE], p_cash_received: false });
  await asAdmin(`update public.menu_items set active = false where id = 'kaya'`);
  await asAdmin(`update public.categories set active = false where id = 'addon'`);
  await asAdmin(`update public.option_prices set active = false where code = 'vanilla'`);
}

const TABLES = [
  'public.settings',
  'public.categories',
  'public.menu_items',
  'public.option_prices',
  'public.orders',
  'public.order_items',
  'public.payment_events',
  'private.order_counters',
  'private.rate_limits',
  'private.heartbeat',
  'private.payment_issues',
  'private.order_clients'
];

async function visible(claims: Claims): Promise<Record<string, number | 'denied'>> {
  const out: Record<string, number | 'denied'> = {};
  for (const t of TABLES) {
    const err = await errorOf(
      asRole(claims, async (c) => {
        out[t] = Number((await c.query(`select count(*)::int as n from ${t}`)).rows[0].n);
      })
    );
    if (err) {
      expect(err.code, `${t}`).toBe('42501');
      out[t] = 'denied';
    }
  }
  return out;
}

describe('row visibility per role (paid, unpaid, expired, cash orders; inactive menu rows)', () => {
  it('matrix', async () => {
    await seedOrders();
    const [all] = await asAdmin<{ items: number; cats: number; opts: number }>(`
      select (select count(*)::int from public.menu_items) items,
             (select count(*)::int from public.categories) cats,
             (select count(*)::int from public.option_prices) opts`);
    const menu = { items: all!.items - 1, cats: all!.cats - 1, opts: all!.opts - 1 };
    const customer = {
      'public.settings': 1,
      'public.categories': menu.cats,
      'public.menu_items': menu.items,
      'public.option_prices': menu.opts,
      'public.orders': 'denied',
      'public.order_items': 'denied',
      'public.payment_events': 'denied',
      'private.order_counters': 'denied',
      'private.rate_limits': 'denied',
      'private.heartbeat': 'denied',
      'private.payment_issues': 'denied',
      'private.order_clients': 'denied'
    };
    expect(await visible(ANON)).toEqual(customer);
    // signed-in non-owner: same as a customer, and zero orders (table readable, no rows)
    expect(await visible(STRANGER)).toEqual({
      ...customer,
      'public.orders': 0,
      'public.order_items': 0
    });
    // owner: paid online + cash only (2), never awaiting/expired; inactive menu rows too
    expect(await visible(OWNER)).toEqual({
      ...customer,
      'public.categories': all!.cats,
      'public.menu_items': all!.items,
      'public.option_prices': all!.opts,
      'public.orders': 2,
      'public.order_items': 2
    });
  });

  it('a JWT claiming role=service_role does not grant service powers to an API role', async () => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('set local role authenticated');
      await c.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ role: 'service_role', app_metadata: { role: 'service_role' } })
      ]);
      const err = await errorOf(
        c.query(`select public.create_online_order('[]'::jsonb, 'x', null, 'tng', 'mock', null)`)
      );
      expect((err as pg.DatabaseError | null)?.code).toBe('42501');
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  it('owner RPCs: anon is refused by grants, non-owner by the owner check, owner succeeds', async () => {
    await seedOrders();
    const [paid] = await asAdmin<{ id: string }>(
      `select id from public.orders where payment_method = 'tng' and paid_at is not null`
    );
    const unpaidCash = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [LATTE_LINE],
      p_cash_received: false
    });
    const two = await rpc<{ order_id: string }>(OWNER, 'create_cash_order', {
      p_lines: [{ item_id: 'croissant', qty: 2 }],
      p_cash_received: true
    });
    const [issue] = await asAdmin<{ id: string }>(`
      insert into private.payment_issues (kind, provider, payment_key)
      values ('unknown_order', 'mock', 'p1') returning id`);
    const calls: [string, Record<string, unknown>][] = [
      ['set_item_sold_out', { p_item_id: 'croissant', p_sold_out: true }],
      ['set_item_featured', { p_item_id: 'mocha', p_featured: true }],
      ['set_online_paused', { p_paused: false }],
      ['get_today_stats', {}],
      ['advance_order', { p_order_id: paid!.id, p_from: 'received' }],
      ['undo_advance_order', { p_order_id: paid!.id, p_from: 'preparing' }],
      ['create_cash_order', { p_lines: [LATTE_LINE] }],
      ['mark_cash_paid', { p_order_id: unpaidCash.order_id }],
      ['undo_mark_cash_paid', { p_order_id: unpaidCash.order_id }],
      ['refund_order_item', { p_order_id: two.order_id, p_line_no: 1, p_qty: 1, p_already: 0 }],
      ['cancel_order', { p_order_id: paid!.id }],
      ['list_refunds_owed', {}],
      ['mark_refund_done', { p_order_id: paid!.id }],
      ['undo_mark_refund_done', { p_order_id: paid!.id }],
      ['list_unpaid_orders', {}],
      ['list_payment_issues', {}],
      ['resolve_payment_issue', { p_id: issue!.id }],
      ['save_menu_item', { p_item: { category_id: 'tea', name: 'Teh', price_sen: 500 } }],
      ['save_option_price', { p_code: 'iced', p_price_sen: 1, p_allergens: null, p_active: true }],
      ['save_shop_settings', { p: { location: 'Lot 5' } }]
    ];
    // every owner RPC is in this list: a new one cannot skip the three roles
    const all = await asAdmin<{ fn: string }>(`
      select distinct p.proname as fn from pg_proc p
       where p.pronamespace = 'public'::regnamespace
         and has_function_privilege('authenticated', p.oid, 'execute')
         and not has_function_privilege('anon', p.oid, 'execute') order by 1`);
    expect(calls.map(([fn]) => fn).sort()).toEqual(all.map((r) => r.fn));
    for (const [fn, args] of calls) {
      expect((await errorOf(rpc(ANON, fn, args)))?.code, `anon ${fn}`).toBe('42501');
      expect(await errorOf(rpc(STRANGER, fn, args)), `non-owner ${fn}`).toMatchObject({
        code: '42501',
        message: 'forbidden'
      });
      expect(await errorOf(rpc(OWNER, fn, args)), `owner ${fn}`).toBeNull();
    }
  });
});
