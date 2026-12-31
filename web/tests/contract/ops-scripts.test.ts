/**
 * The GitHub workflow scripts, run for real: backup -> encrypt -> restore on scratch
 * databases, the uptime check against a fake shop, and keep-alive when not configured.
 * Needs pg_dump, psql and gpg (present on GitHub's runners).
 */
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN_URL } from '../../../supabase/tests/helpers/env.ts';
import { contractDbName } from './global-setup.ts';

const SCRIPTS = resolve(import.meta.dirname, '../../../.github/scripts');
const PASSPHRASE = 'test-only-passphrase-not-a-secret';

async function sh(script: string, env: Record<string, string>, args: string[] = []) {
  try {
    const r = await promisify(execFile)('bash', [join(SCRIPTS, script), ...args], {
      env: { PATH: process.env.PATH!, HOME: process.env.HOME!, ...env }
    });
    return { code: 0, out: r.stdout + r.stderr };
  } catch (e) {
    const err = e as { code: number; stdout: string; stderr: string };
    return { code: err.code, out: err.stdout + err.stderr };
  }
}

const dbUrl = (name: string) => {
  const u = new URL(ADMIN_URL);
  u.pathname = `/${name}`;
  return u.toString();
};

async function query(url: string, sql: string) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return (await c.query(sql)).rows;
  } finally {
    await c.end();
  }
}

/** rows per table, to compare source and restored copy */
async function counts(url: string): Promise<Record<string, number>> {
  const tables = await query(
    url,
    `select schemaname || '.' || tablename as t from pg_tables
      where schemaname in ('public', 'private') and tablename <> 'rate_limits' order by 1`
  );
  const out: Record<string, number> = {};
  for (const { t } of tables) {
    out[t] = Number((await query(url, `select count(*) as n from ${t}`))[0].n);
  }
  return out;
}

describe('backup and restore', () => {
  const source = `${contractDbName()}_src`;
  const target = `${contractDbName()}_dst`;
  const dir = mkdtempSync(join(tmpdir(), 'shop-backup-'));
  let file = '';

  beforeAll(async () => {
    // two copies of the migrated database: one gets orders, the other is "the new project"
    for (const name of [source, target]) {
      await query(ADMIN_URL, `drop database if exists ${name} with (force)`);
      await query(ADMIN_URL, `create database ${name} template ${contractDbName()}`);
    }
    await query(
      dbUrl(source),
      `with o as (
         insert into public.orders (status, payment_method, total_sen, pickup_name,
                                    order_no, business_date, paid_at)
         values ('received', 'cash', 1200, 'Aina 阿娜', 'A001', current_date, now())
         returning id)
       insert into public.order_items (order_id, line_no, item_id, name, unit_price_sen, qty, note)
       select id, 1, 'latte', 'Latte', 1200, 1, E'less ice\\n\\\\. please' from o`
    );
  });

  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    for (const name of [source, target]) {
      await query(ADMIN_URL, `drop database if exists ${name} with (force)`);
    }
  });

  it('refuses a short passphrase and writes nothing', async () => {
    const r = await sh('backup.sh', { BACKUP_DB_URL: dbUrl(source), BACKUP_PASSPHRASE: 'short' }, [
      dir
    ]);
    expect(r.code).not.toBe(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('leaves no file behind when the dump fails', async () => {
    const env = { BACKUP_DB_URL: dbUrl('no_such_database'), BACKUP_PASSPHRASE: PASSPHRASE };
    expect((await sh('backup.sh', env, [dir])).code).not.toBe(0);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('writes an encrypted file that does not show names', async () => {
    const env = { BACKUP_DB_URL: dbUrl(source), BACKUP_PASSPHRASE: PASSPHRASE };
    const r = await sh('backup.sh', env, [dir]);
    expect(r.out).toContain('backup ok');
    file = join(dir, readdirSync(dir)[0]!);
    expect(file).toMatch(/\.sql\.gz\.gpg$/);
    expect(readFileSync(file).includes('Aina')).toBe(false);
  });

  const restore = (env: Record<string, string>) =>
    sh(
      'restore.sh',
      {
        TARGET_DB_URL: dbUrl(target),
        BACKUP_PASSPHRASE: PASSPHRASE,
        CONFIRM: 'replace-all-data',
        ...env
      },
      [file]
    );

  it('will not overwrite without CONFIRM, or with the wrong passphrase', async () => {
    const before = await counts(dbUrl(target));
    expect((await restore({ CONFIRM: '' })).code).not.toBe(0);
    expect((await restore({ BACKUP_PASSPHRASE: `${PASSPHRASE}-wrong` })).code).not.toBe(0);
    expect(await counts(dbUrl(target))).toEqual(before);
  });

  it('restores every row, over whatever the target had', async () => {
    await query(dbUrl(target), `update public.menu_items set price_sen = 1 where id = 'latte'`);
    const r = await restore({});
    expect(r.out).toContain('row counts match');
    expect(await counts(dbUrl(target))).toEqual(await counts(dbUrl(source)));
    const sql = `select o.pickup_name, o.order_no, i.note, i.line_total_sen,
                        (select price_sen from public.menu_items where id = 'latte') as price
                   from public.orders o join public.order_items i on i.order_id = o.id`;
    expect(await query(dbUrl(target), sql)).toEqual(await query(dbUrl(source), sql));
    // the next order item must not collide with a restored id
    await query(
      dbUrl(target),
      `insert into public.order_items (order_id, line_no, name, unit_price_sen, qty)
       select id, 2, 'Latte', 1200, 1 from public.orders`
    );
  });
});

describe('uptime check', () => {
  let server: Server;
  let url = '';
  const broken = new Set<string>();

  beforeAll(async () => {
    const answers: Record<string, [number, string]> = {
      '/': [200, '<script src="/_app/immutable/x.js">'],
      '/rest/v1/menu_items': [200, '[{"id":"latte"}]'],
      '/rest/v1/settings': [200, '[{"online_paused":false}]'],
      '/functions/v1/create-order': [405, '{"error":"method_not_allowed"}'],
      '/functions/v1/payment-webhook': [401, '{"error":"invalid_signature"}'],
      '/functions/v1/check-payment': [400, '{"error":"invalid_request"}'],
      '/functions/v1/reconcile-payments': [401, '{}']
    };
    server = createServer((req, res) => {
      const path = new URL(req.url!, 'http://x').pathname;
      const [status, body] = broken.has(path)
        ? [500, '{"error":"misconfigured"}']
        : (answers[path] ?? [404, '']);
      res.writeHead(status).end(body);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => {
    server.close();
  });

  const check = () =>
    sh('check-site.sh', {
      SITE_URL: url,
      SUPABASE_URL: url,
      SUPABASE_ANON_KEY: 'test',
      CHECK_TRIES: '1',
      NO_PROXY: '127.0.0.1'
    });

  it('passes when everything answers', async () => {
    broken.clear();
    expect((await check()).code).toBe(0);
  });

  it.each([
    '/',
    '/rest/v1/menu_items',
    '/functions/v1/payment-webhook',
    '/functions/v1/reconcile-payments'
  ])('fails when %s is broken', async (path) => {
    broken.clear();
    broken.add(path);
    const r = await check();
    expect(r.code).toBe(1);
    expect(r.out).toContain('is DOWN');
  });

  it('fails when not configured', async () => {
    expect((await sh('check-site.sh', {})).code).toBe(1);
  });
});

describe('keep-alive', () => {
  it('skips before launch', async () => {
    expect((await sh('keepalive.sh', {})).code).toBe(0);
  });
  it('fails loudly once PROJECT_LIVE=true and settings are missing', async () => {
    const r = await sh('keepalive.sh', { PROJECT_LIVE: 'true' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('::error::');
  });
});

describe('deploy instructions', () => {
  const root = resolve(SCRIPTS, '../..');

  it('deploy every Edge Function except the mock one', () => {
    const needed = readdirSync(join(root, 'supabase/functions'), { withFileTypes: true })
      .filter((d) => d.isDirectory() && !['_shared', 'mock-gateway'].includes(d.name))
      .map((d) => d.name);
    for (const doc of ['README.md', 'docs/hitpay-setup.md']) {
      const commands = readFileSync(join(root, doc), 'utf8').match(
        /supabase functions deploy [a-z -]+/g
      )!;
      const documented = commands.join(' ');
      expect(
        needed.filter((n) => !documented.includes(n)),
        doc
      ).toEqual([]);
    }
  });
});

describe('hourly missed-payment check', () => {
  let server: Server;
  let url = '';
  let replies: [number, string][] = [];
  let keys: (string | undefined)[] = [];
  const KEY = 'test-only-key-not-a-secret-0123456789';

  beforeAll(async () => {
    server = createServer((req, res) => {
      keys.push(req.headers['x-reconcile-key'] as string | undefined);
      const [status, body] = replies.shift() ?? [200, '{"checked":0,"paid":0,"failed":0}'];
      res.writeHead(status).end(body);
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(() => {
    server.close();
  });

  const run = (answers: [number, string][], env: Record<string, string> = {}) => {
    replies = answers;
    keys = [];
    return sh('check-payments.sh', {
      SUPABASE_URL: url,
      RECONCILE_KEY: KEY,
      NO_PROXY: '127.0.0.1',
      ...env
    });
  };

  it('is quiet when nothing was missed, and keeps asking while there are more', async () => {
    const r = await run([
      [200, '{"checked":10,"paid":0,"failed":0}'],
      [200, '{"checked":2,"paid":0,"failed":0}']
    ]);
    expect(r).toMatchObject({ code: 0 });
    expect(keys).toEqual([KEY, KEY, KEY]);
    expect(r.out).not.toContain(KEY);
  });

  it('fails (GitHub emails) when it rescued an order', async () => {
    const r = await run([[200, '{"checked":3,"paid":1,"failed":0}']]);
    expect(r.code).toBe(1);
    expect(r.out).toContain('1 paid order(s) had not reached the board');
  });

  it('fails when HitPay or the function does not answer, or it is not set up', async () => {
    expect((await run([[200, '{"checked":0,"paid":0,"failed":4}']])).code).toBe(1);
    expect((await run([[401, '{"error":"no_session"}']])).code).toBe(1);
    expect((await run([], { RECONCILE_KEY: '' })).out).toContain('not set up');
  });
});

describe('backups only from a private repository', () => {
  const withGh = async (answer: string) => {
    const bin = mkdtempSync(join(tmpdir(), 'fake-gh-'));
    writeFileSync(join(bin, 'gh'), `#!/bin/sh\n${answer}\n`, { mode: 0o755 });
    const r = await sh('require-private.sh', {
      PATH: `${bin}:${process.env.PATH}`,
      GITHUB_REPOSITORY: 'x/y'
    });
    rmSync(bin, { recursive: true, force: true });
    return r.code;
  };
  it('stops when public, or when it cannot tell', async () => {
    expect(await withGh('echo true')).toBe(0);
    expect(await withGh('echo false')).not.toBe(0);
    expect(await withGh('exit 1')).not.toBe(0);
  });
});
