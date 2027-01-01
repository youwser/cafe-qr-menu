/**
 * QC4-2 on the PRODUCTION build with the fake backend (tests/ux/fixtures.ts): the cached
 * (stale-while-revalidate) menu never lets a stale item, a failed refresh or a changed
 * price reach Pay unnoticed.
 *   slow refresh   : "Updating menu…", Add disabled until the fresh menu lands;
 *   failed refresh : "Menu may be out of date · Retry", Pay blocked until a fresh menu;
 *   price change   : "Prices updated: new total RM x" before / during Pay, nothing sent.
 * QC4_SHOTS=before|after saves screenshots to /home/claude/review/qc4-fixes/.
 */
import { expect, test, type Page } from '@playwright/test';
import { fakeBackend, type Backend } from '../ux/fixtures.ts';

const KEY = 'kopi-menu-cache-v1';
const item = (page: Page, id: string) => page.locator(`li[data-item-id="${id}"]`);
const SHOTS = process.env.QC4_SHOTS;
async function shot(page: Page, name: string, project: string) {
  if (SHOTS)
    await page.screenshot({
      path: `/home/claude/review/qc4-fixes/${SHOTS}-${project}-${name}.png`
    });
}

async function firstVisit(page: Page): Promise<Backend> {
  const b = await fakeBackend(page);
  await page.goto('/');
  await expect(item(page, 'latte')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k) !== null, KEY)).toBe(true);
  return b;
}

/** Edit the cached menu copy (what a returning phone shows before the refresh). */
async function editCache(page: Page, fn: string) {
  await page.evaluate(
    ({ k, body }) => {
      const c = JSON.parse(localStorage.getItem(k)!);
      new Function('items', body)(c.menu.items);
      localStorage.setItem(k, JSON.stringify(c));
    },
    { k: KEY, body: fn }
  );
}

function countOrders(page: Page) {
  const sent: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/functions/v1/create-order') && r.method() === 'POST') sent.push('x');
  });
  return sent;
}

test.describe('QC4-2 cached menu', () => {
  test('slow refresh: "Updating menu…" and Add disabled, so a sold-out item can never show "Added"', async ({
    page
  }, info) => {
    const b = await firstVisit(page);
    // the cached copy still offers the almond croissant (sold out on the server now)
    b.soldOut = ['almond'];
    b.featured = [...b.featured, 'almond'];
    await editCache(
      page,
      `for (const i of items) if (i.id === 'almond') { i.sold_out = false; i.featured = true; }`
    );
    b.latencyMs = 2500;
    await page.reload();
    const card = page.locator('[data-popular-id="almond"]');
    await expect(card).toBeVisible();
    await shot(page, 'stale-updating', info.project.name);
    const updating = page.getByTestId('menu-updating');
    await expect(updating).toBeVisible();
    await expect(updating).toHaveText(/Updating menu…/);
    await expect(updating).toHaveAttribute('role', 'status');
    await expect(card.getByTestId('popular-add')).toBeDisabled();
    await expect(item(page, 'almond').getByTestId('quick-add')).toBeDisabled();
    await card.getByTestId('popular-add').click({ force: true });
    await expect(card.getByTestId('popular-add')).toHaveAttribute('data-state', 'idle');
    await expect(page.getByTestId('cart-bar')).toHaveCount(0);
    // the fresh menu lands: the notice goes, the almond croissant is sold out, Add works
    await expect(updating).toHaveCount(0, { timeout: 15_000 });
    await expect(card).toHaveCount(0);
    await expect(item(page, 'almond')).toHaveClass(/is-out/);
    await expect(item(page, 'croissant').getByTestId('quick-add')).toBeEnabled();
    await item(page, 'croissant').getByTestId('quick-add').click();
    await expect(page.getByTestId('cart-bar')).toBeVisible();
  });

  test('failed refresh while online: "Menu may be out of date · Retry"; Pay stays blocked until a fresh menu loads', async ({
    page
  }, info) => {
    const b = await firstVisit(page);
    await item(page, 'croissant').getByTestId('quick-add').click();
    await expect(page.getByTestId('cart-bar')).toBeVisible();
    b.menuFails = true;
    const sent = countOrders(page);
    await page.reload();
    if (SHOTS) {
      await page.waitForTimeout(1500);
      await shot(page, 'stale-failed-menu', info.project.name);
    }
    const stale = page.getByTestId('menu-stale');
    await expect(stale).toBeVisible({ timeout: 15_000 });
    await expect(stale).toContainText('Menu may be out of date');
    await expect(page.getByTestId('menu-updating')).toHaveCount(0);
    await page.getByTestId('cart-bar').click();
    await page.getByTestId('pickup-name').fill('Aisyah');
    await expect(page.getByTestId('menu-stale')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('pay')).toBeDisabled();
    await shot(page, 'stale-failed-cart', info.project.name);
    await page.getByTestId('pay').click({ force: true });
    expect(sent).toEqual([]);
    // Retry with the connection back: the fresh menu loads, Pay unblocks
    b.menuFails = false;
    await page.getByTestId('menu-stale').getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('menu-stale')).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByTestId('pay')).toBeEnabled();
  });

  test('a refresh that changes the total before Pay says "Prices updated: new total RM x"', async ({
    page
  }, info) => {
    const b = await firstVisit(page);
    await item(page, 'croissant').getByTestId('quick-add').click();
    // the cached copy has the old price (RM 7.00); the server now charges RM 8.00
    await editCache(page, `for (const i of items) if (i.id === 'croissant') i.price_sen = 700;`);
    b.latencyMs = 1500;
    await page.reload();
    await expect(page.getByTestId('cart-bar')).toContainText('RM 7.00');
    await page.getByTestId('cart-bar').click();
    await expect(page.getByTestId('cart-total')).toHaveText('RM 7.00');
    if (SHOTS) {
      await page.waitForTimeout(2500);
      await shot(page, 'price-changed-before-pay', info.project.name);
    }
    const notice = page.getByTestId('price-changed');
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await expect(notice).toContainText('Prices updated: new total RM 8.00');
    await expect(page.getByTestId('cart-total')).toHaveText('RM 8.00');
  });

  test('a refresh that changes the total during Pay stops it and tells the customer; the next tap pays', async ({
    page
  }) => {
    const b = await firstVisit(page);
    await item(page, 'croissant').getByTestId('quick-add').click();
    await page.getByTestId('cart-bar').click();
    await page.getByTestId('pickup-name').fill('Aisyah');
    await page.goto('/');
    await expect(item(page, 'latte')).toBeVisible();
    await editCache(page, `for (const i of items) if (i.id === 'croissant') i.price_sen = 700;`);
    b.latencyMs = 2000;
    const sent = countOrders(page);
    await page.reload();
    await page.getByTestId('cart-bar').click();
    await expect(page.getByTestId('pay')).toContainText('RM 7.00');
    await page.getByTestId('pay').click(); // still the cached menu: Pay waits for the fresh one
    const notice = page.getByTestId('price-changed');
    await expect(notice).toBeVisible({ timeout: 15_000 });
    await expect(notice).toContainText('Prices updated: new total RM 8.00');
    await expect(page.getByTestId('pay')).toContainText('RM 8.00');
    await page.waitForTimeout(2500);
    expect(sent).toEqual([]);
    expect(b.createOrderBodies).toHaveLength(0);
    // now they have seen the new total: Pay goes through
    b.latencyMs = 0;
    await page.getByTestId('pay').click();
    await expect.poll(() => b.createOrderBodies.length, { timeout: 15_000 }).toBe(1);
  });
});
