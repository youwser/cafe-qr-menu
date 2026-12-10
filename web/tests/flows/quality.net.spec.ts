/**
 * Quality pass on the PRODUCTION build with the fake backend (tests/ux/fixtures.ts):
 * Q7 About sheet is data-driven (nothing when NULL), Q8 live sold-out / paused refresh,
 * Q9 idempotent checkout (request id per attempt).
 */
import { expect, test, type Page } from '@playwright/test';
import { API, fakeBackend, type Backend } from '../ux/fixtures.ts';

const item = (page: Page, id: string) => page.locator(`li[data-item-id="${id}"]`);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

async function menu(page: Page) {
  await page.goto('/');
  await expect(item(page, 'croissant')).toBeVisible({ timeout: 30_000 });
}

// ---- Q7 -------------------------------------------------------------------------------
test('Q7 no business info in settings (seed): no About button, no empty headings', async ({
  page
}) => {
  await fakeBackend(page);
  await menu(page);
  await expect(page.getByTestId('about-open')).toHaveCount(0);
  await expect(page.getByText(/opening hours|halal/i)).toHaveCount(0);
});

test('Q7 only the fields that are set are shown; no sample label in production', async ({
  page
}) => {
  await fakeBackend(page, {
    info: { opening_hours: 'Tue–Sun 7:30 am – 2 pm', contact_phone: '+60 12-345 6789' }
  });
  await menu(page);
  await page.getByTestId('about-open').click();
  const sheet = page.getByRole('dialog', { name: /About/ });
  await expect(sheet.getByTestId('about-hours')).toContainText('Tue–Sun 7:30 am – 2 pm');
  await expect(sheet.getByRole('link', { name: /Call/ })).toHaveAttribute(
    'href',
    'tel:+60123456789'
  );
  await expect(sheet.getByTestId('about-halal')).toHaveCount(0);
  await expect(sheet.getByTestId('about-location')).toHaveCount(0);
  await expect(sheet.getByTestId('about-sample')).toHaveCount(0);
});

// ---- Q8 -------------------------------------------------------------------------------
const liveCalls = (b: Backend) =>
  b.calls.filter((c) => c.startsWith('/rest/v1/menu_items?select=id,sold_out')).length;

test('Q8 while the menu is open, sold-out and paused refresh every 30 s with a small request', async ({
  page
}) => {
  await page.clock.install();
  const b = await fakeBackend(page);
  await menu(page);
  expect(liveCalls(b)).toBe(0);

  b.soldOut = ['croissant'];
  await page.clock.runFor(30_000);
  await expect.poll(() => liveCalls(b)).toBe(1);
  await expect(item(page, 'croissant').getByText('Sold out')).toBeVisible();
  // small payload: only ids + flags, never the whole menu again
  const full = b.calls.filter((c) => c.startsWith('/rest/v1/menu_items?select=id,category_id'));
  expect(full).toHaveLength(1);

  b.paused = true;
  await page.clock.runFor(30_000);
  await expect(page.getByTestId('paused-banner')).toBeVisible();
  expect(liveCalls(b)).toBe(2);
});

test('Q8 the refresh stops while the page is hidden and runs at once on focus / back online', async ({
  page
}) => {
  await page.clock.install();
  const b = await fakeBackend(page);
  await menu(page);
  const setHidden = (hidden: boolean) =>
    page.evaluate((h) => {
      Object.defineProperty(document, 'visibilityState', {
        configurable: true,
        get: () => (h ? 'hidden' : 'visible')
      });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
  await setHidden(true);
  const before = b.calls.length;
  await page.clock.runFor(120_000);
  expect(b.calls.length).toBe(before); // nothing while hidden

  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect.poll(() => liveCalls(b)).toBeGreaterThanOrEqual(1);
  await setHidden(false);
  b.soldOut = ['latte'];
  await page.clock.runFor(30_000);
  await expect(item(page, 'latte').getByText('Sold out')).toBeVisible();
});

test('Q8 the cart page refreshes too: a drink that sells out is flagged before Pay', async ({
  page
}) => {
  await page.clock.install();
  const b = await fakeBackend(page);
  await menu(page);
  await item(page, 'croissant').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  b.soldOut = ['croissant'];
  await page.clock.runFor(30_000);
  await expect(page.getByTestId('cart-issues')).toBeVisible();
  await expect(page.getByTestId('pay')).toBeDisabled();
});

// ---- Q9 -------------------------------------------------------------------------------
test('Q9 a lost reply + second tap on Pay sends the SAME request id; the next order a new one', async ({
  page
}) => {
  const b = await fakeBackend(page);
  let drop = true;
  await page.route(`${API}/functions/v1/create-order`, async (route) => {
    if (route.request().method() === 'POST' && drop) {
      drop = false;
      b.createOrderBodies.push(route.request().postDataJSON()); // the server got it ...
      return route.abort('connectionreset'); // ... the reply never arrives
    }
    return route.fallback();
  });
  await menu(page);
  await item(page, 'croissant').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await page.getByTestId('pickup-name').fill('Retry');
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toContainText('No connection');
  // even after a reload, the same checkout keeps its id
  await page.reload();
  await expect(page.getByTestId('pay')).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);

  const ids = (b.createOrderBodies as { request_id?: string }[]).map((x) => x.request_id);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toMatch(UUID);
  expect(ids[1]).toBe(ids[0]);

  // a new checkout later gets a new id
  await page.goto('/');
  await item(page, 'latte').locator('.item__main').click();
  await page.getByTestId('item-add').click();
  await page.getByTestId('cart-bar').click();
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  const last = (b.createOrderBodies as { request_id?: string }[]).at(-1)!.request_id;
  expect(last).toMatch(UUID);
  expect(last).not.toBe(ids[0]);
});
