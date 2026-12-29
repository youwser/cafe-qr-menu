/**
 * One phone, one browser, a messy customer (asked for on 29 Dec 2026): nothing from an
 * earlier visit slips into a new order, and no refresh, second tap, second tab or Back
 * makes a second order.
 */
import { expect, test, type Page } from '@playwright/test';
import { editDb, fillName, openMenu, quickAdd, readDb, resume, toCart } from './helpers.ts';

const HOUR = 3_600_000;
const orders = async (page: Page) =>
  (await readDb(page)).orders.filter((o) => o.pickup_name === 'Mei').length;
const lines = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('kopi-cart-v1')!).lines.length as number);

/** As if everything this phone saved happened `ms` earlier. */
const longAgo = (page: Page, ms: number) =>
  page.evaluate((ago) => {
    const cart = JSON.parse(localStorage.getItem('kopi-cart-v1') ?? 'null');
    if (cart)
      localStorage.setItem(
        'kopi-cart-v1',
        JSON.stringify({ ...cart, savedAt: cart.savedAt - ago })
      );
    const list = JSON.parse(localStorage.getItem('kopi-orders-v1') ?? '[]') as {
      createdAt: number;
    }[];
    localStorage.setItem(
      'kopi-orders-v1',
      JSON.stringify(list.map((o) => ({ ...o, createdAt: o.createdAt - ago })))
    );
  }, ms);

async function basket(page: Page) {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Mei');
}
/** Noon, so "two hours ago" is always the same day. */
const noon = () => new Date(new Date().setHours(12, 0, 0, 0));

test.describe('coming back later', () => {
  test.beforeEach(({ page }) => page.clock.setSystemTime(noon()));

  test('two hours later: asks first, survives refresh and adding, Pay waits', async ({ page }) => {
    await basket(page);
    await longAgo(page, 2 * HOUR);
    await openMenu(page);
    const ask = page.getByTestId('old-basket');
    await expect(ask).toContainText('1 item left here at 10:00');
    // reopened far down the menu: the question is still on screen
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(300);
    await page.reload();
    await expect(ask).toBeInViewport({ ratio: 1 });
    await page.reload();
    await expect(ask).toBeVisible();
    await quickAdd(page, 'banana', 'Banana Bread');
    await page.reload();
    await expect(ask).toBeVisible();
    await toCart(page);
    await expect(ask).toBeVisible();
    await page.getByTestId('pay').click();
    await expect(ask).toBeInViewport();
    await page.waitForTimeout(600);
    expect(page.url()).toContain('/cart');
    expect(await orders(page)).toBe(0);
    await ask.getByRole('button', { name: 'Keep them' }).click();
    await expect(ask).toHaveCount(0);
    await page.reload();
    await expect(ask).toHaveCount(0);
    await page.getByTestId('pay').click();
    await expect(page.getByTestId('mock-pay')).toBeVisible();
    expect(await orders(page)).toBe(1);
  });

  test('Start fresh empties the basket and keeps the name', async ({ page }) => {
    await basket(page);
    await longAgo(page, 2 * HOUR);
    await openMenu(page);
    await page.getByTestId('old-basket').getByRole('button', { name: 'Start fresh' }).click();
    await expect(page.getByTestId('cart-bar')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('old-basket')).toHaveCount(0);
    expect(await lines(page)).toBe(0);
    await quickAdd(page, 'banana', 'Banana Bread');
    await toCart(page);
    await expect(page.getByTestId('pickup-name')).toHaveValue('Mei');
  });

  test('a tab left open for two hours asks when the customer returns to it', async ({ page }) => {
    await basket(page);
    await expect(page.getByTestId('old-basket')).toHaveCount(0);
    await longAgo(page, 2 * HOUR);
    await resume(page);
    await expect(page.getByTestId('old-basket')).toBeVisible();
  });

  test('ten minutes later: no question, nothing lost', async ({ page }) => {
    await basket(page);
    await longAgo(page, HOUR / 6);
    await page.reload();
    await expect(page.getByTestId('pay')).toBeVisible();
    await expect(page.getByTestId('old-basket')).toHaveCount(0);
  });

  test('the next day: empty basket, no order from yesterday on the menu', async ({ page }) => {
    await basket(page);
    await page.getByTestId('pay').click();
    await expect(page.getByTestId('mock-pay')).toBeVisible();
    await editDb(
      page,
      `const o = db.orders.at(-1); o.status = 'received'; o.order_no = 'A013';
       o.business_date = db.seedDate; o.paid_at = o.status_updated_at = new Date().toISOString();`
    );
    await openMenu(page);
    await expect(page.getByTestId('order-pill')).toHaveCount(1);
    await quickAdd(page, 'banana', 'Banana Bread');
    await expect.poll(() => lines(page)).toBe(1);
    await longAgo(page, 21 * HOUR);
    await page.reload();
    await expect(page.locator('li[data-item-id="banana"]')).toBeVisible();
    await expect(page.getByTestId('order-pill')).toHaveCount(0);
    await expect(page.getByTestId('cart-bar')).toHaveCount(0);
    await expect(page.getByTestId('old-basket')).toHaveCount(0);
  });
});

test.describe('one checkout is one order', () => {
  test('a burst of taps on Pay', async ({ page }) => {
    await basket(page);
    await page.getByTestId('pay').evaluate((b: HTMLElement) => {
      for (let i = 0; i < 5; i++) b.click();
    });
    await expect(page.getByTestId('mock-pay')).toBeVisible();
    expect(await orders(page)).toBe(1);
  });

  test('refresh right after tapping Pay, then Pay again', async ({ page }) => {
    await basket(page);
    await page.getByTestId('pay').evaluate((b: HTMLElement) => {
      b.click();
      setTimeout(() => location.reload(), 30);
    });
    await page.waitForTimeout(1500);
    if (page.url().includes('/cart')) await page.getByTestId('pay').click();
    await expect(page.getByTestId('mock-pay')).toBeVisible();
    expect(await orders(page)).toBe(1);
  });

  test('Back from the payment page and Pay again, three times, with refreshes', async ({
    page
  }) => {
    await basket(page);
    for (let i = 0; i < 3; i++) {
      await page.getByTestId('pay').click();
      await expect(page.getByTestId('mock-pay')).toBeVisible();
      await page.reload();
      await expect(page.getByTestId('mock-pay')).toBeVisible();
      await page.goBack();
      await expect(page.getByTestId('pay')).toBeVisible();
      await page.reload();
    }
    expect(await orders(page)).toBe(1);
  });

  test('Pay in two tabs at once', async ({ page, context }) => {
    await basket(page);
    const other = await context.newPage();
    await other.goto(page.url());
    await expect(other.getByTestId('pay')).toBeVisible();
    await Promise.all([page.getByTestId('pay').click(), other.getByTestId('pay').click()]);
    await expect(page.getByTestId('mock-pay')).toBeVisible();
    await expect(other.getByTestId('mock-pay')).toBeVisible();
    expect(await orders(page)).toBe(1);
  });
});
