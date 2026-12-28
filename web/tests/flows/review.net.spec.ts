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
