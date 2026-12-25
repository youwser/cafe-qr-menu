/**
 * menu_items.allergens, settings.halal_cert_no and settings.payment_gateway:
 * public to read, written only by the service role / SQL editor.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ANON, asAdmin, asRole, errorOf, OWNER, resetDb, STRANGER } from './helpers/db.ts';

const SEED = readFileSync(resolve(import.meta.dirname, '../seed.sql'), 'utf8');
const ROLES = [
  ['anon', ANON],
  ['non-owner', STRANGER],
  ['owner', OWNER]
] as const;

const allergensOf = async (id: string) =>
  (
    await asAdmin<{ allergens: string | null }>(
      `select allergens from public.menu_items where id = $1`,
      [id]
    )
  )[0]!.allergens;

beforeEach(resetDb);

describe('new public columns', () => {
  for (const [name, claims] of ROLES) {
    it(`${name} can read them and cannot write them`, async () => {
      const item = await asRole(claims, (c) =>
        c.query(`select allergens from public.menu_items where id = 'latte'`)
      );
      expect(item.rows).toHaveLength(1);
      const s = await asRole(claims, (c) =>
        c.query(`select halal_cert_no, payment_gateway from public.settings`)
      );
      expect(s.rows[0]).toEqual({ halal_cert_no: null, payment_gateway: null });
      for (const sql of [
        `update public.menu_items set allergens = 'x' where id = 'latte'`,
        `update public.settings set halal_cert_no = 'x'`,
        `update public.settings set payment_gateway = 'x'`
      ]) {
        const err = await errorOf(asRole(claims, (c) => c.query(sql)));
        expect(err, sql).toMatchObject({ code: '42501' });
      }
    });
  }

  it('lengths are limited: 1 to 120 characters for allergens, 1 to 60 for the others', async () => {
    for (const sql of [
      `update public.menu_items set allergens = repeat('x', 121) where id = 'latte'`,
      `update public.menu_items set allergens = '' where id = 'latte'`,
      `update public.settings set halal_cert_no = repeat('x', 61)`,
      `update public.settings set payment_gateway = ''`
    ])
      expect(await errorOf(asAdmin(sql)), sql).not.toBeNull();
    await asAdmin(`update public.menu_items set allergens = repeat('x', 120) where id = 'latte'`);
  });
});

describe('seed allergens', () => {
  it('marks the obvious ones as placeholders and leaves the rest NULL', async () => {
    expect(await allergensOf('almond')).toBe('Almond, wheat, milk, egg (placeholder)');
    expect(await allergensOf('latte')).toBe('Milk (placeholder)');
    expect(await allergensOf('eggs')).toBe('Egg, soy (placeholder)');
    // S3-08: these named fewer allergens than the item's own description / the demo menu
    expect(await allergensOf('banana')).toBe('Wheat, egg, walnut (placeholder)');
    expect(await allergensOf('cookie')).toBe('Wheat, egg, milk (placeholder)');
    expect(await allergensOf('americano')).toBeNull();
    expect(await allergensOf('yuzu')).toBeNull();
  });

  it("a re-run never overwrites the owner's text", async () => {
    await asAdmin(`update public.menu_items set allergens = 'Soy' where id = 'latte'`);
    await asAdmin(SEED);
    expect(await allergensOf('latte')).toBe('Soy');
  });
});
