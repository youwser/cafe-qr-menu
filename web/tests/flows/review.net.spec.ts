/** Fix round (28 Dec 2026), PRODUCTION build: the earlier payment check can be slow or fail. */
import { expect, test } from '@playwright/test';
import { API, fakeBackend } from '../ux/fixtures.ts';

for (const [what, hang] of [
  ['fails', false],
  ['never answers', true]
] as const) {
  test(`Pay creates no second payment while the status check ${what}`, async ({ page }) => {
    const b = await fakeBackend(page, { status: 'awaiting_payment' });
    await page.goto('/');
    await page.locator('li[data-item-id="croissant"]').getByTestId('quick-add').click();
    await page.getByTestId('cart-bar').click();
    await page.getByTestId('pickup-name').fill('Aisyah');
    await page.getByTestId('pay').click();
    await expect(page.getByTestId('mock-pay')).toBeVisible();
    await page.route(`${API}/rest/v1/rpc/get_order_status`, (r) =>
      hang ? undefined : r.abort('internetdisconnected')
    );
    await page.goto('/cart');
    await page.getByTestId('pay').click();
    await expect(page.getByTestId('checkout-error')).toContainText('earlier payment', {
      timeout: 20_000
    });
    expect(b.createOrderBodies).toHaveLength(1);
  });
}

test('too many unpaid orders: said plainly, with the earlier one and cash offered', async ({
  page
}) => {
  await fakeBackend(page, { status: 'awaiting_payment' });
  await page.goto('/');
  await page.locator('li[data-item-id="croissant"]').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await page.getByTestId('pickup-name').fill('Aisyah');
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('mock-pay')).toBeVisible();
  await page.route(`${API}/functions/v1/create-order`, (r) =>
    r.fulfill({
      status: 429,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ error: 'rate_limited', detail: 'open_orders' })
    })
  );
  await page.goto('/cart');
  await page.getByRole('button', { name: 'One more Butter Croissant' }).click();
  await page.getByTestId('pay').click();
  const error = page.getByTestId('checkout-error');
  await expect(error).toContainText('waiting for payment');
  await expect(error).toContainText('cash');
  await error.getByRole('link').click();
  await expect(page).toHaveURL(/\/order\/[0-9a-f]{48}$/);
});

test('the network is at its limit but this phone has no order: does not blame the customer', async ({
  page
}) => {
  await fakeBackend(page, { status: 'awaiting_payment' });
  await page.route(`${API}/functions/v1/create-order`, (r) =>
    r.fulfill({
      status: 429,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ error: 'rate_limited', detail: 'open_orders' })
    })
  );
  await page.goto('/');
  await page.locator('li[data-item-id="croissant"]').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await page.getByTestId('pickup-name').fill('Aisyah');
  await page.getByTestId('pay').click();
  const error = page.getByTestId('checkout-error');
  await expect(error).toContainText('Many people on your network');
  await expect(error).toContainText('truck window');
  await expect(error.getByRole('link')).toHaveCount(0);
});
