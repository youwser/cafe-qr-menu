/**
 * Checks one recorded request against the real database: the same role, table, columns,
 * filters, ordering, RPC name and argument names that PostgREST would use.
 * Returns a list of problems (empty = fine). Nothing is written.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type pg from 'pg';
import type { Recorded } from './capture.ts';

const FUNCTIONS = resolve(import.meta.dirname, '../../../supabase/functions');
const IDENT = /^[a-z_][a-z0-9_]*$/;
/** jsonb arguments whose keys are column names of a table: a misspelt key is a bug. */
const JSON_ARG_TABLES: Record<string, string> = {
  save_menu_item: 'menu_items',
  save_shop_settings: 'settings'
};

const OPERATORS: Record<string, string> = {
  eq: '=',
  neq: '<>',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
  like: 'like',
  ilike: 'ilike'
};

/** Split on commas that are not inside brackets. */
function split(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let part = '';
  for (const c of list) {
    if (c === '(') depth++;
    if (c === ')') depth--;
    if (c === ',' && depth === 0) {
      out.push(part);
      part = '';
    } else part += c;
  }
  return [...out, part].filter(Boolean);
}

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`not a plain column or table name: "${name}"`);
  return `"${name}"`;
}

/** `col` + `eq.value` (PostgREST syntax) to SQL. Values go in as parameters. */
function condition(column: string, expr: string, params: unknown[]): string {
  const dot = expr.indexOf('.');
  const op = expr.slice(0, dot);
  const value = expr.slice(dot + 1);
  if (op === 'not') return `not (${condition(column, value, params)})`;
  const col = ident(column);
  const param = (v: string) => `$${params.push(v.replace(/^"|"$/g, ''))}`;
  if (op === 'is') {
    if (!/^(null|true|false|unknown)$/.test(value)) throw new Error(`bad is.${value}`);
    return `${col} is ${value}`;
  }
  if (op === 'in') return `${col} in (${split(value.slice(1, -1)).map(param).join(',')})`;
  if (!OPERATORS[op]) throw new Error(`unknown filter operator "${op}" on ${column}`);
  return `${col} ${OPERATORS[op]} ${param(value)}`;
}

/** or=(a.eq.1,and(b.gt.2,c.is.null)) */
function logic(kind: 'or' | 'and', list: string, params: unknown[]): string {
  const parts = split(list.replace(/^\(|\)$/g, '')).map((p) => {
    const nested = /^(or|and)(\(.*\))$/.exec(p);
    if (nested) return logic(nested[1] as 'or' | 'and', nested[2]!, params);
    const dot = p.indexOf('.');
    return condition(p.slice(0, dot), p.slice(dot + 1), params);
  });
  return `(${parts.join(` ${kind} `)})`;
}

/** Run one statement as the API role, always rolled back. */
async function asApiRole(db: pg.Client, from: Recorded['from'], sql: string, params: unknown[]) {
  const role = from === 'staff' ? 'authenticated' : 'anon';
  const claims =
    from === 'staff'
      ? {
          role,
          sub: '00000000-0000-4000-8000-000000000001',
          app_metadata: { role: 'owner' }
        }
      : { role };
  await db.query('begin');
  try {
    await db.query(`set local role ${role}`);
    await db.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await db.query(sql, params);
  } finally {
    await db.query('rollback');
  }
}

/** select=a,b,rel(c,d): each table is read with its own columns; embeds need a foreign key. */
async function checkSelect(
  db: pg.Client,
  from: Recorded['from'],
  table: string,
  select: string,
  where: string[],
  order: string[],
  params: unknown[]
): Promise<void> {
  const columns: string[] = [];
  for (const raw of split(select)) {
    const embed = /^(?:[a-z_0-9]+:)?([a-z_0-9]+)(?:![a-z_0-9]+)?\((.*)\)$/s.exec(raw);
    if (embed) {
      const [, child, inner] = embed;
      const fk = await db.query(
        `select 1 from pg_constraint where contype = 'f' and
           ((conrelid = to_regclass($1) and confrelid = to_regclass($2)) or
            (conrelid = to_regclass($2) and confrelid = to_regclass($1)))`,
        [`public.${table}`, `public.${child}`]
      );
      if (!fk.rowCount) throw new Error(`no foreign key links ${table} and ${child}`);
      await checkSelect(db, from, child!, inner!, [], [], []);
    } else if (raw === '*') columns.push('*');
    else if (raw !== 'count') columns.push(ident(raw.replace(/^[a-z_0-9]+:/, '').split('::')[0]!));
  }
  await asApiRole(
    db,
    from,
    `select ${columns.join(',') || '1'} from public.${ident(table)}` +
      (where.length ? ` where ${where.join(' and ')}` : '') +
      (order.length ? ` order by ${order.join(',')}` : '') +
      ' limit 0',
    params
  );
}

async function checkTable(db: pg.Client, r: Recorded, table: string): Promise<void> {
  if (r.method !== 'GET' && r.method !== 'HEAD') {
    throw new Error(`${r.method} on a table: all writes must go through an RPC`);
  }
  const where: string[] = [];
  const order: string[] = [];
  const params: unknown[] = [];
  for (const [key, value] of r.url.searchParams) {
    if (['select', 'limit', 'offset'].includes(key)) continue;
    if (key === 'order') {
      for (const o of split(value)) {
        const [col, ...mods] = o.split('.');
        order.push(`${ident(col!)}${mods.includes('desc') ? ' desc' : ''}`);
      }
    } else if (key === 'or' || key === 'and') where.push(logic(key, value, params));
    else where.push(condition(key, value, params));
  }
  const select = r.url.searchParams.get('select') ?? '*';
  await checkSelect(db, r.from, table, select.replace(/\s+/g, ''), where, order, params);
}

async function columnsOf(db: pg.Client, table: string): Promise<string[]> {
  const res = await db.query(
    `select column_name from information_schema.columns
      where table_schema = 'public' and table_name = $1`,
    [table]
  );
  return res.rows.map((r) => r.column_name as string);
}

async function checkRpc(db: pg.Client, r: Recorded, fn: string): Promise<void> {
  const sent: Record<string, unknown> =
    r.method === 'GET'
      ? Object.fromEntries(r.url.searchParams)
      : ((r.body as Record<string, unknown>) ?? {});
  const res = await db.query(
    `select coalesce(p.proargnames, '{}') as names, p.proargmodes::text[] as modes,
            p.pronargs as total, p.pronargdefaults as defaults,
            has_function_privilege($2, p.oid, 'execute') as allowed
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = $1`,
    [fn, r.from === 'staff' ? 'authenticated' : 'anon']
  );
  if (!res.rowCount) throw new Error(`no function public.${fn} in the database`);
  const names = Object.keys(sent);
  const reasons: string[] = [];
  for (const row of res.rows) {
    const inArgs = (row.names as string[])
      .filter((_, i) => !row.modes || ['i', 'b', 'v'].includes(row.modes[i]))
      .slice(0, row.total);
    const required = inArgs.slice(0, row.total - row.defaults);
    const unknown = names.filter((n) => !inArgs.includes(n));
    const missing = required.filter((n) => !names.includes(n));
    if (unknown.length) reasons.push(`has no argument ${unknown.join(', ')}`);
    else if (missing.length) reasons.push(`needs argument ${missing.join(', ')}`);
    else if (!row.allowed) reasons.push(`may not be run by this role`);
    else {
      const table = JSON_ARG_TABLES[fn];
      if (!table) return;
      const columns = await columnsOf(db, table);
      const bad = Object.values(sent)
        .filter((v): v is object => typeof v === 'object' && v !== null)
        .flatMap((v) => Object.keys(v))
        .filter((k) => !columns.includes(k));
      if (bad.length) throw new Error(`public.${fn}: ${table} has no column ${bad.join(', ')}`);
      return;
    }
  }
  throw new Error(`public.${fn} ${reasons.join('; ')} (sent: ${names.join(', ') || 'nothing'})`);
}

export async function checkRequest(db: pg.Client, r: Recorded): Promise<string[]> {
  const path = r.url.pathname;
  try {
    let m: RegExpExecArray | null;
    if (path.startsWith('/auth/v1/')) return [];
    if ((m = /^\/rest\/v1\/rpc\/([^/]+)$/.exec(path))) await checkRpc(db, r, m[1]!);
    else if ((m = /^\/rest\/v1\/([^/]+)$/.exec(path))) await checkTable(db, r, m[1]!);
    else if ((m = /^\/functions\/v1\/([^/]+)$/.exec(path))) {
      if (!existsSync(resolve(FUNCTIONS, m[1]!, 'index.ts'))) {
        throw new Error(`no Edge Function supabase/functions/${m[1]}/index.ts`);
      }
    } else if ((m = /^\/storage\/v1\/object\/([a-z-]+)(?:\/(.+))?$/.exec(path))) {
      // bucket and file name as the migration allows them
      const names = m[2] ? [m[2]] : (r.body as { prefixes: string[] }).prefixes;
      const bucket = await db.query(`select 1 from storage.buckets where id = $1`, [m[1]]);
      if (!bucket.rowCount) throw new Error(`no storage bucket ${m[1]}`);
      const bad = names.filter((n) => !/^[a-z0-9_-]{1,80}\.(jpg|webp)$/.test(n));
      if (bad.length) throw new Error(`file name not allowed: ${bad.join(', ')}`);
    } else throw new Error('unknown kind of request');
    return [];
  } catch (e) {
    return [`${r.from}.${r.caller}: ${r.method} ${path} -> ${(e as Error).message}`];
  }
}
