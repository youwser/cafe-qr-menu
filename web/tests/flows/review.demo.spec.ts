/**
 * Fix round after the outside review (28 Dec 2026), DEMO build: paying twice (H1), cash
 * (M1), offline (M2), unknown addresses (M3), translations (M4), allergens, shop hours,
 * the expired screen and the quick picks.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  addWithOptions,
  editDb,
  fillName,
  item,
  noSideways,
  openMenu,
  quickAdd,
  readDb,
  resume,
  toCart
} from './helpers.ts';

/** Basket (croissant + curry puff) → Pay → the payment page. */
async function toPayment(page: Page): Promise<void> {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await quickAdd(page, 'currypuff', 'Curry Puff');
  await toCart(page);
  await fillName(page, 'Aiman');
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('mock-pay')).toBeVisible();
}

/** The gateway's webhook arrives while no page of ours is looking. */
const webhook = (page: Page) =>
  editDb(
    page,
    `const o = db.orders.at(-1);
     o.status = 'received'; o.order_no = 'A013';
     o.business_date = db.seedDate;
     o.paid_at = o.status_updated_at = new Date().toISOString();`
  );

/** Pay, close the tab, open the menu again in a new one; the payment went through. */
async function paidAndClosed(page: Page): Promise<Page> {
  await toPayment(page);
  const next = await page.context().newPage();
  await next.goto('about:blank');
  await page.close();
  return next;
}

const orderCount = async (page: Page) =>
  (await readDb(page)).orders.filter((o) => o.pickup_name === 'Aiman').length;

const cartLines = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('kopi-cart-v1')!).lines.length as number);

test('paid, tab closed, menu reopened: the basket is emptied and says why', async ({ page }) => {
  const p = await paidAndClosed(page);
  await p.goto('/');
  await webhook(p);
  await p.reload();
  await expect(p.getByTestId('paid-notice')).toContainText('A013');
  await expect(p.getByTestId('cart-bar')).toHaveCount(0);
  expect(await cartLines(p)).toBe(0);
  await p.getByTestId('paid-notice').getByRole('link').click();
  await expect(p.getByTestId('order-no')).toHaveText('A013');
});

test('paid, menu already open when the payment is confirmed: it notices by itself', async ({
  page
}) => {
  const p = await paidAndClosed(page);
  await p.goto('/');
  await expect(p.getByTestId('cart-bar')).toBeVisible();
  await webhook(p);
  await expect(p.getByTestId('paid-notice')).toContainText('A013', { timeout: 15_000 });
  await expect(p.getByTestId('cart-bar')).toHaveCount(0);
});

test('direct /cart after paying shows the order, not a Pay button', async ({ page }) => {
  const p = await paidAndClosed(page);
  await p.goto('/');
  await webhook(p);
  await p.goto('/cart');
  await expect(p.getByTestId('order-no')).toHaveText('A013');
  expect(await cartLines(p)).toBe(0);
});

test('two tabs: the tab still on the cart empties, and cannot pay again', async ({ page }) => {
  await toPayment(page);
  const other = await page.context().newPage();
  await other.goto('/cart');
  await expect(other.getByTestId('cart-line')).toHaveCount(2);
  await page.getByTestId('mock-pay').click();
  await expect(page.getByTestId('order-no')).toHaveText('A013');
  await expect(other.getByTestId('cart-line')).toHaveCount(0);
  await expect(other.getByTestId('pay')).toHaveCount(0);
});

test('added something after paying: only the paid items leave the basket', async ({ page }) => {
  const p = await paidAndClosed(page);
  await p.goto('/');
  await quickAdd(p, 'cookie', 'Chocolate Chip Cookie');
  await webhook(p);
  await resume(p);
  await expect(p.getByTestId('paid-notice')).toBeVisible();
  await expect(p.getByTestId('cart-bar-count')).toHaveText('1');
  await toCart(p);
  await expect(p.getByTestId('cart-line')).toHaveAttribute('data-item-id', 'cookie');
});

test('the same basket again needs a deliberate "Order the same again"', async ({ page }) => {
  const p = await paidAndClosed(page);
  await p.goto('/');
  await webhook(p);
  await p.reload();
  await expect(p.getByTestId('paid-notice')).toBeVisible();
  await quickAdd(p, 'currypuff', 'Curry Puff');
  await quickAdd(p, 'croissant', 'Butter Croissant');
  await toCart(p);
  const banner = p.getByTestId('repeat-order');
  await expect(banner).toContainText('A013');
  await expect(banner.getByRole('link')).toBeVisible();
  await p.getByTestId('pay').click();
  await expect(p).toHaveURL(/\/cart$/);
  await expect(banner).toBeFocused();
  expect(await orderCount(p)).toBe(1);
  await banner.getByRole('button', { name: 'Order the same again' }).click();
  await expect(banner).toHaveCount(0);
  await p.getByTestId('pay').click();
  await expect(p.getByTestId('mock-pay')).toBeVisible();
  expect(await orderCount(p)).toBe(2);
});

test('paid but not yet confirmed, then offline at Pay: no second payment', async ({ page }) => {
  const p = await paidAndClosed(page);
  await p.goto('/cart');
  await expect(p.getByTestId('pay')).toBeEnabled();
  await p.context().setOffline(true);
  await p.getByTestId('pay').click();
  await expect(p.getByTestId('checkout-error')).toContainText('earlier payment');
  expect(await orderCount(p)).toBe(1);
  await p.context().setOffline(false);
});

test('confirmed late, after the order expired: Pay finds it and shows the order', async ({
  page
}) => {
  const p = await paidAndClosed(page);
  await p.goto('/');
  await editDb(p, `db.orders.at(-1).status = 'expired';`);
  await p.goto('/cart');
  await expect(p.getByTestId('pay')).toBeEnabled();
  await webhook(p);
  await p.getByTestId('pay').click();
  await expect(p.getByTestId('order-no')).toHaveText('A013');
  expect(await orderCount(p)).toBe(1);
  expect(await cartLines(p)).toBe(0);
});

test('cash is explained before checkout', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await expect(page.getByTestId('cash-note')).toContainText('window');
  // beside Pay, seen without scrolling
  await expect(page.getByTestId('cash-note')).toBeInViewport();
});

test('quick picks on an empty basket include the curry puff', async ({ page }) => {
  await openMenu(page);
  await editDb(
    page,
    `db.items.filter(i => ['kopipeng','croissant','tehtarik'].includes(i.id))
    .forEach(i => i.sold_out = true);`
  );
  await page.goto('/cart');
  await expect(page.getByRole('button', { name: 'Add Curry Puff' })).toBeVisible();
});

test('unknown addresses show a page with a way back, without reloading', async ({ page }) => {
  let loads = 0;
  // whole documents fetched (history.replaceState also counts as a "navigation")
  page.on('request', (r) => {
    if (r.resourceType() === 'document') loads++;
  });
  for (const path of ['/Cart', '/menu', '/order', '/nonsense', '/staff/nonsense']) {
    loads = 0;
    await page.goto(path);
    await expect(page.getByTestId('error-page')).toBeVisible();
    await page.waitForTimeout(1000);
    expect(loads, path).toBe(1);
  }
  await page.goto('/menu');
  await page.getByTestId('error-home').click();
  await expect(item(page, 'latte')).toBeVisible();
});

test('"View order" offline opens the basket, which says it is offline', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await page.waitForLoadState('networkidle');
  await page.context().setOffline(true);
  await page.getByTestId('cart-bar').click();
  await expect(page.getByTestId('cart-offline')).toBeVisible();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await page.context().setOffline(false);
});

test('a page that cannot load shows the branded error page, not a raw 500', async ({ page }) => {
  await openMenu(page);
  await page.waitForLoadState('networkidle');
  await page.context().setOffline(true);
  // the policy pages are not preloaded
  await page.locator('a[href="/legal/terms"]').first().click();
  await expect(page.getByTestId('error-page')).toContainText('No connection');
  await expect(page.locator('body')).not.toContainText('Internal Error');
  await page.getByTestId('error-retry').click();
  await expect(page.getByTestId('error-page')).toBeVisible();
  await page.getByTestId('error-home').click();
  await expect(item(page, 'latte')).toBeVisible();
  await page.context().setOffline(false);
});

for (const [lang, text] of [
  ['zh', /[一-鿿]/],
  ['ms', /susu/i]
] as const) {
  test(`item descriptions are translated (${lang})`, async ({ page }) => {
    await page.addInitScript((l) => localStorage.setItem('kopi-lang', l), lang);
    await page.goto('/');
    await expect(item(page, 'latte')).toBeVisible();
    await expect(item(page, 'latte')).not.toContainText('silky steamed milk');
    await expect(item(page, 'latte')).toContainText(text);
  });
}

test('"Contains" follows the chosen extras', async ({ page }) => {
  await openMenu(page);
  await item(page, 'americano').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  const contains = sheet.getByTestId('item-allergens');
  await expect(sheet).toContainText('Ask us about allergens');
  await expect(contains).toHaveCount(0);
  await sheet.getByRole('checkbox', { name: /^Oat milk/ }).check();
  await expect(contains).toHaveText('Contains: Oats (gluten)');
  await sheet.getByRole('checkbox', { name: /^Hazelnut/ }).check();
  await expect(contains).toHaveText('Contains: Oats (gluten), Nuts (hazelnut)');
  await sheet.getByRole('checkbox', { name: /^Oat milk/ }).uncheck();
  await expect(contains).toHaveText('Contains: Nuts (hazelnut)');
});

test('outside the online hours: closed, next opening shown, basket kept', async ({ page }) => {
  await addBasket(page);
  // closed every day except tomorrow 08:00
  await editDb(
    page,
    `const d = ((new Date(Date.now() + 8 * 3600e3).getUTCDay() + 6) % 7) + 1;
     db.shop = { ...db.shop, online_hours: { [(d % 7) + 1]: { open: '08:00', close: '14:00' } } };`
  );
  await page.reload();
  await expect(page.getByTestId('closed-banner')).toContainText('tomorrow');
  await expect(page.getByTestId('closed-banner')).toContainText('8:00');
  await expect(page.getByTestId('open-pill')).toHaveText('Closed');
  await toCart(page);
  await expect(page.getByTestId('closed-banner')).toContainText('tomorrow');
  await expect(page.getByTestId('pay')).toBeDisabled();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await noSideways(page);
});

test('the shop closing while on the cart: Pay is refused and the basket kept', async ({ page }) => {
  await addBasket(page);
  await toCart(page);
  await fillName(page, 'Aiman');
  await expect(page.getByTestId('pay')).toBeEnabled();
  await editDb(page, `db.shop = { ...db.shop, online_hours: {} };`);
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('closed-banner')).toBeVisible();
  await expect(page.getByTestId('pay')).toBeDisabled();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  expect(await orderCount(page)).toBe(0);
});

async function addBasket(page: Page) {
  await openMenu(page);
  await addWithOptions(page, 'latte');
}

test('the expired screen gives something to show at the truck', async ({ page }) => {
  await toPayment(page);
  await editDb(page, `db.orders.at(-1).status = 'expired';`);
  const token = (await readDb(page)).orders.at(-1)!.public_token;
  await page.goto(`/order/${token}`);
  const slip = page.getByTestId('truck-slip');
  await expect(slip).toContainText('Aiman');
  await expect(slip).toContainText('RM 12.00');
  await expect(slip).toContainText(/\d{1,2}:\d{2}/);
});
