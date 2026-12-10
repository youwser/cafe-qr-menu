import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { API, fakeBackend, MOCK_REF, TOKEN } from './fixtures.ts';

// Friendly-UI guarantees on the PRODUCTION customer build (fake API, see fixtures.ts):
// no way from a customer page to the owner's pages, item pictures that never show a
// broken image, and first-visit hints that show once.

const IMG = `${API}/storage/v1/object/public/menu`;
const row = (page: Page, id: string) => page.locator(`li[data-item-id="${id}"]`);

/** Every <img> on the page that finished loading without a picture (a broken-image icon). */
const brokenImages = (page: Page) =>
  page.evaluate(() =>
    [...document.images]
      .filter((i) => i.complete && i.naturalWidth === 0 && i.getBoundingClientRect().height > 0)
      .map((i) => i.src)
  );

async function expectNoStaff(page: Page, where: string) {
  await page.waitForLoadState('networkidle');
  const links = await page.evaluate(() =>
    [...document.querySelectorAll('a[href]')]
      .map((a) => a.getAttribute('href')!)
      .filter((h) => /(^|\/)staff(\/|$|\?|#)/.test(h))
  );
  expect(links, where).toEqual([]);
  expect(await page.locator('body').innerText(), where).not.toMatch(/\bstaff\b/i);
}

test('no customer page links to or mentions the staff pages', async ({ page }) => {
  const b = await fakeBackend(page);
  await page.goto('/');
  await expect(row(page, 'latte')).toBeVisible();
  await expectNoStaff(page, 'menu');

  await page.goto('/cart');
  await expect(page.getByTestId('cart-empty')).toBeVisible();
  await expectNoStaff(page, 'empty cart');

  await page.goto('/');
  await row(page, 'croissant').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await expect(page.getByTestId('pay')).toBeVisible();
  await expectNoStaff(page, 'cart');

  b.status = 'awaiting_payment';
  await page.goto(`/pay/mock/${MOCK_REF}?return=/order/${TOKEN}`);
  await expect(page.getByTestId('mock-pay')).toBeVisible();
  await expectNoStaff(page, 'mock payment');

  for (const status of [
    'awaiting_payment',
    'received',
    'preparing',
    'ready',
    'collected',
    'expired',
    'cancelled'
  ]) {
    b.status = status;
    await page.goto(`/order/${TOKEN}`);
    await expect(page.getByTestId('order-status')).toHaveAttribute('data-status', status);
    await expectNoStaff(page, status);
  }
  await page.goto('/order/not-a-token');
  await expectNoStaff(page, 'unknown order');
});

test('item pictures: shown when they load, the icon when missing or broken', async ({ page }) => {
  await fakeBackend(page, {
    images: {
      americano: `${IMG}/americano.png`,
      latte: `${IMG}/missing-latte.jpg`, // 404
      cookie: `${IMG}/cookie.png` // far below the fold
    }
  });
  await page.goto('/');
  await expect(row(page, 'latte')).toBeVisible();

  // a picture that loads
  const pic = row(page, 'americano').locator('img');
  await expect(pic).toBeVisible();
  await expect(pic).toHaveAttribute('decoding', 'async');
  await expect(pic).toHaveAttribute('loading', 'lazy');
  await expect(pic).toHaveAttribute('alt', '');
  expect(await pic.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await expect(row(page, 'americano').locator('svg.picon')).toHaveCount(0);

  // broken URL: falls back to the icon, no broken image
  await expect(row(page, 'latte').locator('svg.picon')).toBeVisible();
  await expect(row(page, 'latte').locator('img')).toHaveCount(0);
  // no URL (NULL): the icon
  await expect(row(page, 'mocha').locator('svg.picon')).toBeVisible();
  await expect(row(page, 'mocha').locator('img')).toHaveCount(0);

  // the tile has a fixed size whether it shows a picture or an icon
  const box = async (id: string) => (await row(page, id).getByTestId('item-pic').boundingBox())!;
  const [a, l, m] = [await box('americano'), await box('latte'), await box('mocha')];
  expect([a.width, a.height]).toEqual([l.width, l.height]);
  expect([m.width, m.height]).toEqual([l.width, l.height]);

  expect(await brokenImages(page)).toEqual([]);

  // the options page (hero) uses the same fallback
  await row(page, 'latte').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  await expect(sheet.locator('svg.picon')).toBeVisible();
  await expect(sheet.locator('img')).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Close' }).click();
  await row(page, 'americano').locator('.item__main').click();
  await expect(sheet.locator('img')).toBeVisible();
  expect(await brokenImages(page)).toEqual([]);
});

test('first-visit hints show once, and can be dismissed', async ({ page }) => {
  await fakeBackend(page);
  await page.goto('/');
  await expect(row(page, 'latte')).toBeVisible();
  const menuHint = page.getByTestId('hint-menu');
  await expect(menuHint).toHaveText(/Tap a drink to choose hot or iced, size and sugar\./);
  await menuHint.getByRole('button', { name: 'Dismiss tip' }).click();
  await expect(menuHint).toBeHidden();

  await page.reload();
  await expect(row(page, 'latte')).toBeVisible();
  await expect(menuHint).toHaveCount(0);

  // the cart tip, also once (not dismissed this time: leaving the page counts as seen)
  await row(page, 'croissant').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  const cartHint = page.getByTestId('hint-cart');
  await expect(cartHint).toContainText('We’ll call this name when it’s ready.');
  await page.reload();
  await expect(page.getByTestId('pay')).toBeVisible();
  await expect(cartHint).toHaveCount(0);
  // the plain field hint stays for everyone
  await expect(page.locator('#name-hint')).toBeVisible();
});

test('first-visit hint: a browser without storage just shows it', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      }
    });
  });
  await fakeBackend(page);
  await page.goto('/');
  await expect(row(page, 'latte')).toBeVisible();
  await expect(page.getByTestId('hint-menu')).toBeVisible();
});

// Review screenshot (REVIEW_DIR=/path, iPhone 13 only): an item whose picture is broken.
test('review screenshot: broken item picture', async ({ page }, info) => {
  const dir = process.env.REVIEW_DIR;
  test.skip(!dir || info.project.name !== 'customer-iphone13', 'set REVIEW_DIR');
  mkdirSync(dir!, { recursive: true });
  await fakeBackend(page, {
    images: { latte: `${IMG}/missing-latte.jpg`, americano: `${IMG}/americano.png` }
  });
  await page.goto('/');
  await expect(row(page, 'latte').locator('svg.picon')).toBeVisible();
  await page.getByTestId('hint-menu').getByRole('button', { name: 'Dismiss tip' }).click();
  await row(page, 'latte').locator('.item__main').click();
  await expect(page.getByTestId('item-sheet').locator('svg.picon')).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${dir}/6-item-broken-image.png` });
});

test('Pay shows a spinner and "Working…" while the order is being created', async ({ page }) => {
  const b = await fakeBackend(page);
  await page.goto('/');
  await row(page, 'croissant').getByTestId('quick-add').click();
  await expect(page.getByTestId('toast')).toHaveText('Added Butter Croissant');
  await page.getByTestId('cart-bar').click();
  await page.getByTestId('pickup-name').fill('Aisyah');
  b.latencyMs = 1500;
  const pay = page.getByTestId('pay');
  await expect(pay).toHaveText('Pay RM 8.00 with Touch ’n Go');
  await pay.click();
  await expect(pay).toHaveText('Working…');
  await expect(pay).toHaveAttribute('aria-busy', 'true');
  await expect(pay.locator('.busy-spin')).toBeVisible();
  await expect(page).toHaveURL(/\/pay\/mock\//);
});
