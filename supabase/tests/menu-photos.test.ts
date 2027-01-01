/** Menu photos: who may add them, and which addresses the menu accepts. */
import { beforeEach, describe, expect, it } from 'vitest';
import { ANON, asAdmin, asRole, errorOf, OWNER, resetDb, rpc, STRANGER } from './helpers/db.ts';

beforeEach(async () => {
  await resetDb();
  await asAdmin(`delete from storage.objects`);
});

const add = (who: typeof OWNER, name: string, bucket = 'menu-photos') =>
  asRole(who, (c) =>
    c.query(`insert into storage.objects (bucket_id, name) values ($1, $2)`, [bucket, name])
  );

describe('photo bucket', () => {
  it('is public to read, small pictures only', async () => {
    expect(
      await asAdmin(
        `select public, file_size_limit::int as max, allowed_mime_types as types
           from storage.buckets where id = 'menu-photos'`
      )
    ).toEqual([{ public: true, max: 409600, types: ['image/jpeg', 'image/webp'] }]);
  });

  it('only the owner adds and removes photos, and only with a plain name in this bucket', async () => {
    await add(OWNER, 'abc-123.jpg');
    expect((await errorOf(add(ANON, 'x.jpg')))?.code).toBe('42501');
    expect((await errorOf(add(STRANGER, 'x.jpg')))?.code).toBe('42501');
    for (const name of ['../x.jpg', 'a/b.jpg', 'x.svg', 'x.html', 'X.JPG', '.jpg']) {
      expect((await errorOf(add(OWNER, name)))?.code, name).toBe('42501');
    }
    await asAdmin(`insert into storage.buckets (id, name) values ('other', 'other')
                   on conflict do nothing`);
    expect((await errorOf(add(OWNER, 'x.jpg', 'other')))?.code).toBe('42501');

    const del = (who: typeof OWNER) =>
      asRole(who, (c) => c.query(`delete from storage.objects where name = 'abc-123.jpg'`));
    expect((await del(STRANGER)).rowCount).toBe(0);
    expect((await del(ANON)).rowCount).toBe(0);
    // nobody swaps the picture behind an address
    expect(
      (await asRole(OWNER, (c) => c.query(`update storage.objects set name = 'evil.jpg'`))).rowCount
    ).toBe(0);
    expect((await del(OWNER)).rowCount).toBe(1);
  });
});

describe('save_menu_item: image_url', () => {
  const save = (image_url: unknown) =>
    rpc(OWNER, 'save_menu_item', { p_item: { id: 'croissant', image_url } });
  const now = async () =>
    (await asAdmin(`select image_url from public.menu_items where id = 'croissant'`))[0];
  const URL_OK = 'https://abc.supabase.co/storage/v1/object/public/menu-photos/a-1.jpg';

  it('accepts an uploaded photo, keeps it when not sent, removes it with null', async () => {
    await save(URL_OK);
    expect(await now()).toEqual({ image_url: URL_OK });
    await rpc(OWNER, 'save_menu_item', { p_item: { id: 'croissant', price_sen: 850 } });
    expect(await now()).toEqual({ image_url: URL_OK });
    await save(null);
    expect(await now()).toEqual({ image_url: null });
  });

  it('refuses any other address', async () => {
    for (const bad of [
      'http://abc.supabase.co/storage/v1/object/public/menu-photos/a.jpg',
      'https://evil.example/a.jpg',
      'https://abc.supabase.co/storage/v1/object/public/other/a.jpg',
      'https://abc.supabase.co/storage/v1/object/public/menu-photos/../other/a.jpg',
      'data:image/jpeg;base64,AAAA',
      `${URL_OK}?x=1`,
      '',
      5,
      {}
    ]) {
      expect((await errorOf(save(bad)))?.message, JSON.stringify(bad)).toBe('invalid_menu_item');
    }
    expect(await now()).toEqual({ image_url: null });
  });
});
