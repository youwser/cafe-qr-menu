/**
 * "Popular" row (menu_items.featured) and the owner's switch for it, set_item_featured.
 * Column: readable by anon like the rest of the menu, writable only through the RPC.
 * RPC: exercised as anon, as an authenticated non-owner and as the owner.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { ANON, OWNER, STRANGER, asAdmin, asRole, errorOf, resetDb, rpc } from './helpers/db.ts';

beforeEach(resetDb);

const featuredIds = async () =>
  (
    await asAdmin<{ id: string }>(`select id from public.menu_items where featured order by id`)
  ).map((r) => r.id);

describe('menu_items.featured', () => {
  it('is a NOT NULL boolean that defaults to false', async () => {
    const [col] = await asAdmin<{ data_type: string; is_nullable: string; d: string }>(`
      select data_type, is_nullable, column_default as d
        from information_schema.columns
       where table_schema = 'public' and table_name = 'menu_items' and column_name = 'featured'`);
    expect(col).toEqual({ data_type: 'boolean', is_nullable: 'NO', d: 'false' });
    await asAdmin(
      `insert into public.menu_items (id, category_id, name, price_sen) values ('newone', 'coffee', 'New', 500)`
    );
    const [r] = await asAdmin<{ featured: boolean }>(
      `select featured from public.menu_items where id = 'newone'`
    );
    expect(r?.featured).toBe(false);
  });

  it('the seed features five sensible items: Kopi-O, Latte, Americano, Teh Tarik, Croissant', async () => {
    expect(await featuredIds()).toEqual(['americano', 'croissant', 'kopio', 'latte', 'tehtarik']);
  });

  it('anon reads it with the menu (active items only, as before)', async () => {
    await asAdmin(`update public.menu_items set active = false where id = 'kopio'`);
    const rows = await asRole(ANON, async (c) =>
      (
        await c.query<{ id: string }>('select id from public.menu_items where featured order by id')
      ).rows.map((r) => r.id)
    );
    expect(rows).toEqual(['americano', 'croissant', 'latte', 'tehtarik']);
  });

  it('nobody writes it directly: anon, non-owner and owner are refused by grants', async () => {
    for (const who of [ANON, STRANGER, OWNER]) {
      const err = await errorOf(
        asRole(who, (c) =>
          c.query(`update public.menu_items set featured = true where id = 'mocha'`)
        )
      );
      expect(err?.code, who.role).toBe('42501');
    }
    expect(await featuredIds()).not.toContain('mocha');
  });
});

describe('set_item_featured(item, featured)', () => {
  it('anon: refused by grants', async () => {
    const err = await errorOf(
      rpc(ANON, 'set_item_featured', { p_item_id: 'mocha', p_featured: true })
    );
    expect(err?.code).toBe('42501');
  });

  it('authenticated non-owner: refused by the owner check', async () => {
    const err = await errorOf(
      rpc(STRANGER, 'set_item_featured', { p_item_id: 'mocha', p_featured: true })
    );
    expect(err).toMatchObject({ code: '42501', message: 'forbidden' });
    expect(await featuredIds()).not.toContain('mocha');
  });

  it('owner: turns an item on and off; unknown items are an order_error', async () => {
    await rpc(OWNER, 'set_item_featured', { p_item_id: 'mocha', p_featured: true });
    expect(await featuredIds()).toContain('mocha');
    await rpc(OWNER, 'set_item_featured', { p_item_id: 'latte', p_featured: false });
    expect(await featuredIds()).not.toContain('latte');
    // null means off, like set_item_sold_out
    await rpc(OWNER, 'set_item_featured', { p_item_id: 'mocha', p_featured: null });
    expect(await featuredIds()).not.toContain('mocha');
    const err = await errorOf(
      rpc(OWNER, 'set_item_featured', { p_item_id: 'nope', p_featured: true })
    );
    expect(err).toMatchObject({ hint: 'order_error', message: 'unknown_item' });
  });

  it('does not touch prices, sold-out or anything else on the row', async () => {
    const before = await asAdmin(
      `select price_sen, sold_out, active, sort, name from public.menu_items where id = 'mocha'`
    );
    await rpc(OWNER, 'set_item_featured', { p_item_id: 'mocha', p_featured: true });
    const after = await asAdmin(
      `select price_sen, sold_out, active, sort, name from public.menu_items where id = 'mocha'`
    );
    expect(after).toEqual(before);
  });
});

describe('seed.sql re-run (QC4-6)', () => {
  const SEED = readFileSync(resolve(import.meta.dirname, '../seed.sql'), 'utf8');

  /** Everything the seed writes, as text (updated_at included: not even a no-op update). */
  const snapshot = () =>
    asAdmin(`
      select 'item' as t, to_jsonb(m) as r from public.menu_items m
      union all select 'cat', to_jsonb(c) from public.categories c
      union all select 'opt', to_jsonb(o) from public.option_prices o
      union all select 'set', to_jsonb(s) from public.settings s
      order by 1, 2`);

  it("never resets the owner's Popular picks", async () => {
    await rpc(OWNER, 'set_item_featured', { p_item_id: 'latte', p_featured: false });
    await rpc(OWNER, 'set_item_featured', { p_item_id: 'mocha', p_featured: true });
    await asAdmin(SEED);
    expect(await featuredIds()).toEqual(['americano', 'croissant', 'kopio', 'mocha', 'tehtarik']);
  });

  it('changes nothing at all in a menu the owner has edited (insert only)', async () => {
    await asAdmin(`
      update public.menu_items set price_sen = 1350, name = 'House Latte', allergens = null,
             description = 'Ours', i18n = '{}', featured = false where id = 'latte';
      update public.menu_items set featured = false;
      delete from public.menu_items where id = 'mocha';
      update public.categories set name = 'Drinks' where id = 'coffee';
      update public.option_prices set price_sen = 250, active = false where code = 'oat_milk';
      delete from public.option_prices where code = 'vanilla';
      update public.settings set business_name = 'Real Truck', timezone = 'Asia/Kuching';
    `);
    const before = await snapshot();
    await asAdmin(SEED);
    await asAdmin(SEED);
    expect(await snapshot()).toEqual(before);
  });
});

describe('seed translations', () => {
  it('every item has a Malay and a Chinese description and keeps its Chinese name', async () => {
    const rows = await asAdmin<{ id: string; i18n: Record<string, Record<string, string>> }>(
      `select id, i18n from public.menu_items`
    );
    expect(rows).toHaveLength(41);
    for (const { id, i18n } of rows) {
      expect(i18n.ms?.description, id).toMatch(/^[A-Z].{5,119}\.$/);
      expect(i18n.zh?.description, id).toMatch(/^.*[\u4e00-\u9fff].*。$/);
      expect(i18n.zh?.name, id).toMatch(/[\u4e00-\u9fff]/);
    }
  });
});
