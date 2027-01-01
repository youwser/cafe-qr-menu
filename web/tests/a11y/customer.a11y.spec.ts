import type { BrowserContext, Page } from '@playwright/test';
import { card, editDbSilently, expect, signIn, test } from '../owner/helpers.ts';
import { scan } from './axe.ts';

// A11Y-C: axe scan of every customer screen and state (demo build, iPhone 13).

const item = (page: Page, id: string) => page.locator(`li[data-item-id="${id}"]`);

async function menu(page: Page) {
  await page.goto('/');
  await expect(item(page, 'latte')).toBeVisible();
}

async function toCart(page: Page) {
  await menu(page);
  await item(page, 'croissant').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await expect(page).toHaveURL(/\/cart$/);
}

async function pay(page: Page, method: 'tng' | 'duitnow' = 'tng') {
  await toCart(page);
  await page.getByTestId('pickup-name').fill('Aina');
  if (method === 'duitnow') await page.getByTestId('pay-duitnow').check();
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
}

async function paidStatus(page: Page) {
  await pay(page);
  await page.getByTestId('mock-pay').click();
  await expect(page.getByTestId('order-no')).toHaveText('A013');
}

async function staffAdvance(context: BrowserContext, times: number) {
  const staff = await context.newPage();
  await signIn(staff);
  const c = card(staff, 'A013');
  for (let i = 0; i < times; i++) {
    const tab = ['new', 'preparing', 'ready'][i]!;
    await staff.getByTestId(`tab-${tab}`).click();
    await c.getByTestId('advance').click();
    await expect(staff.getByTestId('toast')).toContainText('#A013 moved');
  }
  await staff.close();
}

test('A11Y-C1 menu (with demo notes open), search with no results', async ({ page }) => {
  await menu(page);
  await scan(page, 'menu');
  await page.getByText('About this demo').click();
  await scan(page, 'menu + about demo');
  await page.getByTestId('menu-search').fill('zzz');
  await expect(page.getByTestId('no-results')).toBeVisible();
  await scan(page, 'menu: no results');
});

test('A11Y-C2 item options sheet, item in cart, menu paused', async ({ page }) => {
  await menu(page);
  await item(page, 'latte').locator('.item__main').click();
  await expect(page.getByTestId('item-sheet')).toBeVisible();
  await scan(page, 'item sheet');
  await page.getByTestId('item-add').click();
  await expect(page.getByTestId('cart-bar')).toBeVisible();
  await scan(page, 'menu with cart bar');
  await editDbSilently(page, 'db.settings.onlinePaused = true;');
  await page.reload();
  await expect(page.getByTestId('paused-banner')).toBeVisible();
  await scan(page, 'menu paused');
});

test('A11Y-C3 cart: empty, filled, missing name, sold out at checkout', async ({ page }) => {
  await page.goto('/cart');
  await expect(page.getByTestId('cart-empty')).toBeVisible();
  await scan(page, 'cart empty');
  await toCart(page);
  await scan(page, 'cart');
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('name-error')).toBeVisible();
  await scan(page, 'cart: name missing');
  await page.getByTestId('pickup-name').fill('Aina');
  await editDbSilently(page, "db.items.find((i) => i.id === 'croissant').sold_out = true;");
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toBeVisible();
  await scan(page, 'cart: sold out at checkout');
});

test('A11Y-C4 mock payment: TNG, DuitNow QR, failure', async ({ page }) => {
  await pay(page);
  await scan(page, 'pay TNG');
  await page.getByTestId('mock-fail').click();
  await expect(page.getByTestId('mock-failed')).toBeVisible();
  await scan(page, 'pay failed');
  await page.getByTestId('mock-cancel').click();
  await page.getByTestId('pay-duitnow').check();
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('mock-qr')).toBeVisible();
  await scan(page, 'pay DuitNow QR');
});

test('A11Y-C5 order status: received, preparing, ready, cancelled, unknown link', async ({
  page,
  context
}) => {
  test.setTimeout(90_000);
  await paidStatus(page);
  await scan(page, 'status received');
  await staffAdvance(context, 1);
  await expect(page.getByTestId('status-line')).toContainText('Preparing', { timeout: 12_000 });
  await scan(page, 'status preparing');
  const staff = await context.newPage();
  await signIn(staff);
  await staff.getByTestId('tab-preparing').click();
  await card(staff, 'A013').getByTestId('advance').click();
  await staff.close();
  await expect(page.getByTestId('ready-banner')).toBeVisible({ timeout: 12_000 });
  await scan(page, 'status ready');

  await page.goto(`/order/${'0'.repeat(48)}`);
  await expect(page.locator('main')).toContainText(/find|not found|link/i);
  await scan(page, 'status: unknown link');

  // cancelled: a second order, cancelled by the owner
  await page.goto('/');
  await paidStatusAgain(page);
  const s2 = await context.newPage();
  await signIn(s2);
  await card(s2, 'A014').getByTestId('card-more').click(); // Cancel lives in More (Q14)
  await card(s2, 'A014').getByRole('button', { name: 'Cancel order' }).click();
  await s2.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
  await s2.close();
  await expect(page.getByTestId('status-line')).toContainText('Cancelled', { timeout: 12_000 });
  await scan(page, 'status cancelled');
});

async function paidStatusAgain(page: Page) {
  await item(page, 'banana').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await page.getByTestId('pickup-name').fill('Ben');
  await page.getByTestId('pay').click();
  await page.getByTestId('mock-pay').click();
  await expect(page.getByTestId('order-no')).toHaveText('A014');
}

test('A11Y-C9 policy pages in both languages, footers', async ({ page }) => {
  for (const path of ['/legal/privacy', '/legal/refund', '/legal/terms']) {
    await page.goto(path);
    for (const lang of ['en', 'ms']) {
      await page.getByTestId(`lang-${lang}`).click();
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await scan(page, `${path} (${lang})`);
    }
  }
  await menu(page);
  await page.getByTestId('about-open').click();
  await scan(page, 'about sheet with seller info');
});
