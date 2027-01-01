/** Customer fixes from the two outside reviews (31 Dec 2026). */
import { expect, test } from '@playwright/test';
import { editDb, item, openMenu, quickAdd, toCart } from './helpers.ts';

test('"kopi o" shows Kopi-O first; "kosong" finds something', async ({ page }) => {
  await openMenu(page);
  await page.locator('#menu-search').fill('kopi o');
  await expect(page.locator('li[data-item-id]').first()).toHaveAttribute('data-item-id', 'kopio');
  await expect(item(page, 'espresso')).toHaveCount(0);
  await page.locator('#menu-search').fill('kosong');
  await expect(item(page, 'kopio')).toBeVisible();
});

test('the total leaves out an item that sold out', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await quickAdd(page, 'currypuff', 'Curry Puff');
  await toCart(page);
  const total = page.getByTestId('cart-total');
  const before = await total.innerText();
  await editDb(page, `db.items.find((i) => i.id === 'currypuff').sold_out = true;`);
  await page.reload();
  await expect(total).not.toHaveText(before);
  await expect(total).toContainText('RM');
});

test('the note example fits hot and iced', async ({ page }) => {
  await openMenu(page);
  await item(page, 'latte').getByRole('button').first().click();
  const note = page.getByTestId('item-note');
  await expect(note).toHaveAttribute('placeholder', 'e.g. Extra hot');
  await page.getByRole('radio', { name: /Iced/ }).check({ force: true });
  await expect(note).toHaveAttribute('placeholder', 'e.g. Less ice');
});

test('a link preview and a home-screen icon exist; the loading text goes away', async ({
  page,
  request
}) => {
  const html = await (await request.get('/')).text();
  expect(html).toContain('name="description"');
  expect(html).toContain('property="og:title"');
  expect(html).toContain('id="boot"');
  const icon = await (await request.get('/apple-touch-icon.png')).body();
  expect(icon.subarray(1, 4).toString()).toBe('PNG');
  await openMenu(page);
  await expect(page.locator('#boot')).toHaveCount(0);
  await expect(page).toHaveTitle('Kopi Kinari');
  await page.goto('/cart');
  await expect(page).toHaveTitle('Your order · Kopi Kinari');
});

test('arrows scroll the strips with a mouse, and never show on a phone', async ({
  page,
  browser
}) => {
  await openMenu(page);
  await expect(page.getByTestId('scroll-next')).toHaveCount(0);
  const desk = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    isMobile: false,
    hasTouch: false,
    baseURL: new URL(page.url()).origin
  });
  const p = await desk.newPage();
  await p.goto('/');
  const row = p.getByTestId('popular');
  await row.getByTestId('scroll-next').click();
  await expect(row.getByTestId('scroll-prev')).toBeVisible();
  await desk.close();
});
