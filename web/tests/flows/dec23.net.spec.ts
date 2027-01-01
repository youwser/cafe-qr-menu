/** Dec 23 quality pass on the PRODUCTION build (fake backend: the network can fail). */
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

test('N1 create-order fails on the network: in-app error, Retry sends the same request id', async ({
  page
}) => {
  await fakeBackend(page);
  const ids: string[] = [];
  let down = true;
  await page.route(`${API}/functions/v1/create-order`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    ids.push((route.request().postDataJSON() as { request_id: string }).request_id);
    return down ? route.abort('internetdisconnected') : route.fallback();
  });
  await cartWithOrder(page);
  await page.getByTestId('pay').click();
  const err = page.getByTestId('checkout-error');
  await expect(err).toContainText('No connection — you have not been charged. Try again.');
  await expect(page.getByTestId('pickup-name')).toHaveValue('Aisyah');
  down = false;
  await err.getByRole('button', { name: 'Retry' }).click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  expect(ids).toHaveLength(2);
  expect(ids[1]).toBe(ids[0]);
});

test('N4 the browser says online but the refresh fails: the cart says so within 15 s', async ({
  page
}) => {
  await page.clock.install();
  await fakeBackend(page);
  let down = false;
  await page.route(`${API}/rest/**`, (r) =>
    down ? r.abort('internetdisconnected') : r.fallback()
  );
  await cartWithOrder(page);
  await expect(page.getByTestId('cart-offline')).toHaveCount(0);
  down = true;
  await page.clock.runFor(15_000);
  await expect(page.getByTestId('cart-offline')).toContainText('Can’t reach the truck');
  down = false;
  await page.clock.runFor(15_000);
  await expect(page.getByTestId('cart-offline')).toHaveCount(0);
});

test('N10 halal shows only with a certificate number', async ({ page }) => {
  const b = await fakeBackend(page, {
    info: { halal_status: 'Halal-certified', opening_hours: 'Tue–Sun', halal_cert_no: null }
  });
  await page.goto('/');
  await page.getByTestId('about-open').click();
  const sheet = page.getByRole('dialog', { name: /About/ });
  await expect(sheet.getByTestId('about-hours')).toBeVisible();
  await expect(sheet.getByTestId('about-halal')).toHaveCount(0);
  b.info.halal_cert_no = 'JAKIM-123';
  await page.reload();
  await page.getByTestId('about-open').click();
  await expect(sheet.getByTestId('about-halal')).toContainText('Halal-certified');
  await expect(sheet.getByTestId('about-halal')).toContainText('Certificate no. JAKIM-123');
});

test('N12 the confirm names the business and the gateway from settings', async ({ page }) => {
  const b = await fakeBackend(page, { info: { payment_gateway: 'CHIP' } });
  await cartWithOrder(page);
  // the fixture's create-order answers RM 21.00 whatever is in the cart
  await expect(page.getByTestId('pay-to')).toHaveText(
    'You’ll pay RM 8.00 to Kopi Kinari (fixture) via CHIP'
  );
  b.info.payment_gateway = null;
  await page.reload();
  await expect(page.getByTestId('pay-to')).toHaveText(
    'You’ll pay RM 8.00 to Kopi Kinari (fixture) via our payment provider'
  );
});
