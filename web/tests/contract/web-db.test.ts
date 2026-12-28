/**
 * Contract test: does the web app still match the database?
 * The other tests use the demo backend, route mocks or raw SQL, so a renamed column or
 * RPC argument passes all of them and breaks only on the real site.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { captureRequests, PUBLIC_API, STAFF_API, WEB, type Recorded } from './capture.ts';
import { checkRequest } from './check.ts';
import { contractDbName } from './global-setup.ts';
import { ADMIN_URL } from '../../../supabase/tests/helpers/env.ts';

const url = new URL(ADMIN_URL);
url.pathname = `/${contractDbName()}`;
const db = new pg.Client({ connectionString: url.toString() });

let requests: Recorded[] = [];
let problems: string[] = [];

beforeAll(async () => {
  await db.connect();
  ({ requests, problems } = await captureRequests());
});
afterAll(async () => {
  await db.end();
});

const apiSource = () => [PUBLIC_API, STAFF_API].map((f) => readFileSync(f, 'utf8')).join('\n');

/** Every name the source mentions, e.g. rpc<T>('advance_order' -> advance_order. */
const mentioned = (pattern: RegExp) => [...apiSource().matchAll(pattern)].map((m) => m[1]!);

describe('web app <-> database', () => {
  it('called every function in api/public.ts and api/staff.ts', () => {
    expect(problems).toEqual([]);
    expect(requests.length).toBeGreaterThan(15);
  });

  it('every request matches the migrations (columns, filters, RPC and argument names)', async () => {
    const found: string[] = [];
    for (const r of requests) found.push(...(await checkRequest(db, r)));
    expect([...new Set(found)]).toEqual([]);
  });

  it('missed no table, RPC or function written in the source', () => {
    const paths = requests.map((r) => r.url.pathname);
    const notSeen = [
      ...mentioned(/\brpc(?:<[^()]*?>)?\(\s*['"`]([a-z_0-9]+)['"`]/g).map((n) => `rpc/${n}`),
      ...mentioned(/\/rest\/v1\/(rpc\/[a-z_0-9]+|[a-z_0-9]+)/g),
      ...mentioned(/\bsb\s*\.from\(\s*['"`]([a-z_0-9]+)['"`]/g)
    ]
      .map((n) => `/rest/v1/${n}`)
      .concat(
        mentioned(/(?:\/functions\/v1\/|functions\.invoke(?:<[^()]*?>)?\(\s*['"`])([a-z-]+)/g).map(
          (n) => `/functions/v1/${n}`
        )
      )
      .filter((p) => !paths.includes(p));
    expect([...new Set(notSeen)]).toEqual([]);
  });

  it('live updates listen to a table that is published', async () => {
    const tables = mentioned(/postgres_changes[^}]*?table:\s*['"`]([a-z_0-9]+)['"`]/g);
    expect(tables.length).toBeGreaterThan(0);
    const published = await db.query(
      `select tablename from pg_publication_tables
        where pubname = 'supabase_realtime' and schemaname = 'public'`
    );
    expect(published.rows.map((r) => r.tablename)).toEqual(expect.arrayContaining(tables));
  });

  it('only api/public.ts and api/staff.ts talk to the backend (else it is not checked)', () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const file = join(dir, name);
        if (statSync(file).isDirectory()) walk(file);
        else if (/\.(ts|svelte)$/.test(name) && !name.endsWith('.test.ts')) {
          if (file === PUBLIC_API || file === STAFF_API) continue;
          const src = readFileSync(file, 'utf8');
          if (/\.rpc\(|\bsb\s*\.from\(|\/rest\/v1\/|\/functions\/v1\/|getStaffClient/.test(src)) {
            offenders.push(relative(WEB, file));
          }
        }
      }
    };
    walk(resolve(WEB, 'src'));
    expect(offenders).toEqual([]);
  });
});

// The checker itself: each kind of mistake must be reported.
describe('the contract check notices mistakes', () => {
  const check = (from: Recorded['from'], path: string, body: unknown = null) =>
    checkRequest(db, {
      from,
      caller: 'broken',
      method: body ? 'POST' : 'GET',
      url: new URL(path, 'http://contract.invalid'),
      body
    });
  const id = '00000000-0000-4000-8000-000000000009';

  it.each<[string, Recorded['from'], string, unknown, RegExp]>([
    ['a column', 'public', '/rest/v1/menu_items?select=id,no_such', null, /no_such/],
    ['an embedded column', 'staff', '/rest/v1/orders?select=id,order_items(nmae)', null, /nmae/],
    [
      'a filter column',
      'staff',
      '/rest/v1/orders?select=id&busines_date=eq.2026-01-01',
      null,
      /busines_date/
    ],
    [
      'a column inside or=',
      'staff',
      '/rest/v1/orders?select=id&or=(stauts.eq.ready)',
      null,
      /stauts/
    ],
    ['a filter value', 'staff', '/rest/v1/orders?select=id&status=in.(redy)', null, /redy/],
    ['an order column', 'staff', '/rest/v1/orders?select=id&order=paidat', null, /paidat/],
    ['a private table', 'public', '/rest/v1/orders?select=id', null, /permission denied/],
    [
      'an RPC name',
      'staff',
      '/rest/v1/rpc/set_item_soldout',
      { p_item_id: 'latte' },
      /no function/
    ],
    ['an argument name', 'staff', '/rest/v1/rpc/advance_order', { p_orderid: id }, /p_orderid/],
    [
      'a missing argument',
      'staff',
      '/rest/v1/rpc/advance_order',
      { p_order_id: id },
      /needs argument p_from/
    ],
    ['an owner RPC as customer', 'public', '/rest/v1/rpc/cancel_order', { p_order_id: id }, /role/],
    ['an Edge Function name', 'public', '/functions/v1/create-orders', {}, /no Edge Function/]
  ])('%s', async (_, from, path, body, message) => {
    expect((await check(from, path, body)).join()).toMatch(message);
  });

  it('and accepts a correct one', async () => {
    const path =
      '/rest/v1/orders?select=id,order_items(name)&or=(status.in.(ready),id.eq.' + id + ')';
    expect(await check('staff', path)).toEqual([]);
  });
});
