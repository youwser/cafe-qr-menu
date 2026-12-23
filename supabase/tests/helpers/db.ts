/**
 * Helpers to run SQL as the Supabase API roles (anon / authenticated / service_role)
 * the same way PostgREST does: SET LOCAL ROLE + request.jwt.claims.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll } from 'vitest';
import type { RpcClient } from '../../functions/_shared/store.ts';
import { testDbUrl } from './env.ts';

export const pool = new pg.Pool({ connectionString: testDbUrl(), max: 4 });
afterAll(async () => {
  await pool.end();
});

export const OWNER_ID = '00000000-0000-4000-8000-000000000001';
export const STRANGER_ID = '00000000-0000-4000-8000-000000000002';

export type Claims =
  | { role: 'anon' }
  | { role: 'service_role' }
  | { role: 'authenticated'; sub: string; app_metadata?: Record<string, unknown> };

export const ANON: Claims = { role: 'anon' };
export const SERVICE: Claims = { role: 'service_role' };
export const OWNER: Claims = {
  role: 'authenticated',
  sub: OWNER_ID,
  app_metadata: { provider: 'email', role: 'owner' }
};
export const STRANGER: Claims = {
  role: 'authenticated',
  sub: STRANGER_ID,
  app_metadata: { provider: 'email' }
};

const ROLES = new Set(['anon', 'authenticated', 'service_role']);

/** Run fn inside a transaction as the given API role. Commits on success. */
export async function asRole<T>(claims: Claims, fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  if (!ROLES.has(claims.role)) throw new Error('bad role');
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${claims.role}`);
    await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    const result = await fn(c);
    await c.query('commit');
    return result;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/** Run SQL as the database owner (migrations role). */
export async function asAdmin<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = []
): Promise<T[]> {
  const r = await pool.query(sql, params);
  return r.rows as T[];
}

function toParam(v: unknown): unknown {
  return v !== null && typeof v === 'object' && !(v instanceof Date) ? JSON.stringify(v) : v;
}

/** Call public.<fn>(named args) as a role; returns the scalar result. */
export async function rpc<T = unknown>(
  claims: Claims,
  fn: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  if (!/^[a-z_][a-z0-9_]*$/.test(fn)) throw new Error('bad fn');
  const keys = Object.keys(args);
  for (const k of keys) if (!/^[a-z_][a-z0-9_]*$/.test(k)) throw new Error('bad arg');
  const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
  return asRole(claims, async (c) => {
    const res = await c.query(
      sql,
      keys.map((k) => toParam(args[k]))
    );
    return res.rows[0].r as T;
  });
}

/** supabase-js-shaped RpcClient backed by Postgres, for testing the real Edge Function store. */
export function pgRpcClient(claims: Claims = SERVICE): RpcClient {
  return {
    async rpc(fn, args = {}) {
      try {
        return { data: await rpc(claims, fn, args), error: null };
      } catch (e) {
        const err = e as pg.DatabaseError;
        return {
          data: null,
          error: {
            message: err.message,
            details: err.detail ?? null,
            hint: err.hint ?? null,
            code: err.code
          }
        };
      }
    }
  };
}

const SEED = readFileSync(resolve(import.meta.dirname, '../../seed.sql'), 'utf8');

/** Restore a clean state: no orders/events/counters, seed menu, defaults. */
export async function resetDb(): Promise<void> {
  await pool.query(`
    truncate public.order_items, public.payment_events, public.orders,
             private.order_counters, private.rate_limits restart identity cascade;
    -- nothing picked for "Popular": the seed fills its defaults (it keeps owner picks)
    update public.menu_items set featured = false, allergens = null;
    update public.settings set halal_cert_no = null, payment_gateway = null;
  `);
  await pool.query(SEED);
  await pool.query(`
    update public.settings set online_paused = false, timezone = 'Asia/Kuala_Lumpur', order_prefix = 'A';
    update public.categories set active = true;
    update public.option_prices set active = true;
    update public.menu_items set active = true, sold_out = (id = 'almond'), image_url = null;
  `);
}

/** Error code (message) raised by a promise, or null if it resolved. */
export async function errorOf(
  p: Promise<unknown>
): Promise<{ message: string; code?: string; hint?: string } | null> {
  try {
    await p;
    return null;
  } catch (e) {
    const err = e as pg.DatabaseError;
    return { message: err.message, code: err.code, hint: err.hint };
  }
}

export const LATTE_LINE = { item_id: 'latte', qty: 1, options: { temp: 'iced', size: 'large' } }; // 1200+100+200
