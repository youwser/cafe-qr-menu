/** Dec 24 security hardening, phone side (PRODUCTION build, fake backend). */
import { expect, test, type Page } from '@playwright/test';
import { API, fakeBackend } from '../ux/fixtures.ts';

async function cartWithOrder(page: Page) {
  await page.goto('/');
  const row = page.locator('li[data-item-id="croissant"]');
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await page.getByTestId('pickup-name').fill('Aisyah');
}

test('H1 SR-01 "payment being prepared" is retried by itself with the same request id', async ({
  page
}) => {
  await fakeBackend(page);
  const ids: string[] = [];
  await page.route(`${API}/functions/v1/create-order`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push((route.request().postDataJSON() as { request_id: string }).request_id);
    if (ids.length === 1) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'payment_pending', retryAfterS: 2 })
      });
    }
    return route.fallback();
  });
  await cartWithOrder(page);
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//, { timeout: 10_000 });
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
});

test('H2 SR-01 an expired checkout: friendly message, and Pay starts a NEW request id', async ({
  page
}) => {
  await fakeBackend(page);
  const ids: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  await page.route(`${API}/functions/v1/create-order`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON() as { request_id: string };
    bodies.push(body);
    ids.push(body.request_id);
    if (ids.length === 1) {
      return route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'order_expired' })
      });
    }
    return route.fallback();
  });
  await cartWithOrder(page);
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toContainText(
    'If you already paid, don’t pay again: show this at the truck.'
  );
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  expect(ids).toHaveLength(2);
  expect(ids[1]).not.toBe(ids[0]);
  // RT-02 off in this build (no site key): no token is sent, nothing from Cloudflare
  expect(bodies.every((b) => !('turnstile_token' in b))).toBe(true);
});

test('H3 RT-02 off: no Turnstile script or request on menu, cart or checkout', async ({ page }) => {
  const cloudflare: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('challenges.cloudflare.com')) cloudflare.push(r.url());
  });
  await fakeBackend(page);
  await cartWithOrder(page);
  await expect(page.getByTestId('robot-check')).toHaveCount(0);
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  expect(cloudflare).toEqual([]);
});
