/** The guard that stops an unfinished shop from being published. */
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const WEB = resolve(import.meta.dirname, '../..');
const SCRIPT = join(WEB, 'scripts/release-check.mjs');

interface Release {
  releaseProblems(o: { env: object; web?: string; fetcher?: typeof fetch }): Promise<string[]>;
  menuColumns(web?: string): { items?: string; settings?: string };
}
const load = (): Promise<Release> => import(/* @vite-ignore */ SCRIPT);

const ENV = {
  VITE_SUPABASE_URL: 'https://abcdefgh.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'sb_publishable_1234567890',
  VITE_TURNSTILE_SITE_KEY: '0x4AAAAAAAreal'
};
const SETTINGS = { business_name: 'Kopi Kinari', contact_phone: '012', payment_gateway: 'HitPay' };

const backend = (settings: object, allergens: string | null = 'Milk'): typeof fetch =>
  (async (url: string) =>
    Response.json(url.includes('/settings') ? [settings] : [{ allergens }])) as typeof fetch;

describe('release check', () => {
  // a copy of the two source files it reads, with the owner's details filled in
  const web = mkdtempSync(join(tmpdir(), 'release-'));

  beforeAll(() => {
    cpSync(join(WEB, 'src/lib/api/public.ts'), join(web, 'src/lib/api/public.ts'));
    mkdirSync(join(web, 'src/lib/customer'), { recursive: true });
    writeBusiness(false, 'filled in');
  });
  afterAll(() => rmSync(web, { recursive: true, force: true }));

  function writeBusiness(draft: boolean, value: string) {
    const fields = ['ssmNo', 'address', 'email', 'privacyContact', 'effectiveDate', 'refundRules'];
    writeFileSync(
      join(web, 'src/lib/customer/business.ts'),
      `export const POLICIES_DRAFT: boolean = ${draft};
       export const OWNER_DETAILS = ${JSON.stringify(Object.fromEntries(fields.map((f) => [f, value])))};`
    );
  }

  it('passes a finished shop', async () => {
    const { releaseProblems } = await load();
    expect(await releaseProblems({ env: ENV, web, fetcher: backend(SETTINGS) })).toEqual([]);
  });

  it('fails the repository as it is today: draft policies, no seller details', async () => {
    const { releaseProblems } = await load();
    const found = (await releaseProblems({ env: {} })).join('\n');
    expect(found).toContain('POLICIES_DRAFT');
    expect(found).toContain('OWNER_DETAILS');
    expect(found).toContain('VITE_SUPABASE_URL is not set');
    expect(found).toContain('VITE_TURNSTILE_SITE_KEY');
  });

  const jwt = `x.${Buffer.from('{"role":"service_role"}').toString('base64url')}.y`;
  it.each<[string, object, RegExp]>([
    ['localhost', { VITE_SUPABASE_URL: 'http://127.0.0.1:54321' }, /real https/],
    ['the secret key', { VITE_SUPABASE_ANON_KEY: jwt }, /SECRET/],
    ['the example key', { VITE_SUPABASE_ANON_KEY: 'paste-anon-key' }, /placeholder/],
    ['a test robot-check key', { VITE_TURNSTILE_SITE_KEY: '1x00000000000000000000AA' }, /test key/]
  ])('rejects %s', async (_, env, message) => {
    const { releaseProblems } = await load();
    const found = await releaseProblems({
      env: { ...ENV, ...env },
      web,
      fetcher: backend(SETTINGS)
    });
    expect(found.join()).toMatch(message);
  });

  it('rejects placeholders in the database and a database that is behind', async () => {
    const { releaseProblems } = await load();
    const bad = await releaseProblems({
      env: ENV,
      web,
      fetcher: backend(
        { business_name: 'Kopi (placeholder)', contact_phone: null, payment_gateway: '' },
        'Milk (placeholder)'
      )
    });
    expect(bad).toHaveLength(4);
    const behind = await releaseProblems({
      env: ENV,
      web,
      fetcher: (async () => new Response('column does not exist', { status: 400 })) as typeof fetch
    });
    expect(behind.join()).toContain('supabase db push');
  });

  it('can still find the column lists it checks', async () => {
    const { menuColumns } = await load();
    expect(menuColumns().items).toContain('price_sen');
    expect(menuColumns().settings).toContain('business_name');
  });

  it('does nothing without the flag (previews, CI), fails with it', () => {
    const run = (flag?: string) =>
      execFileSync('node', [SCRIPT], {
        env: { PATH: process.env.PATH, ...(flag ? { RELEASE_CHECK: flag } : {}) },
        stdio: 'pipe'
      }).toString();
    expect(run()).toContain('skipped');
    expect(() => run('production')).toThrow();
    expect(() => run('yes')).toThrow();
  });

  it('runs first in the production build, and not in the demo build', () => {
    const { scripts } = JSON.parse(readFileSync(join(WEB, 'package.json'), 'utf8'));
    expect(scripts.build).toMatch(/^node scripts\/release-check\.mjs && vite build/);
    expect(scripts['build:demo']).not.toContain('release-check');
  });
});
