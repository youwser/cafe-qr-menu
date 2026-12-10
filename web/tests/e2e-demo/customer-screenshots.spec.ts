import { expect, test } from '@playwright/test';

// Review screenshots of the customer app (iPhone 13). Only runs when SCREENSHOT_DIR is set:
//   SCREENSHOT_DIR=/path npm run test:e2e:demo -- --project=iphone-13 customer-screenshots
const dir = process.env.SCREENSHOT_DIR;

test('customer review screenshots', async ({ page, context }, info) => {
  test.skip(!dir || info.project.name !== 'iphone-13', 'set SCREENSHOT_DIR');
  const shot = async (name: string, fullPage = false) => {
    await page.waitForTimeout(250);
    await page.screenshot({ path: `${dir}/${name}.png`, fullPage });
  };
  const item = (id: string) => page.locator(`li[data-item-id="${id}"]`);

  await page.goto('/');
  await item('latte').waitFor();
  await item('croissant').getByTestId('quick-add').click();
  await page.getByTestId('toast').waitFor({ state: 'detached' });
  await page.evaluate(() => window.scrollTo(0, 0));
  await shot('1-menu');

  await page.getByTestId('menu-search').fill('bubble tea');
  await shot('2-search-no-results');
  await page.getByTestId('menu-search').fill('');

  await item('latte').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  await sheet.getByRole('radio', { name: /^Iced/ }).check();
  await sheet.getByRole('radio', { name: /^Large/ }).check();
  await sheet.getByRole('button', { name: /^Extras/ }).click();
  await sheet.getByRole('checkbox', { name: /^Oat milk/ }).check();
  await shot('3-item-sheet');
  await sheet.getByTestId('item-add').click();
  await expect(sheet).toBeHidden();

  // the croissant sells out while the customer is choosing
  await page.evaluate(() => {
    const db = JSON.parse(localStorage.getItem('kopi-demo-db-v1')!);
    db.items.find((i: { id: string }) => i.id === 'croissant').sold_out = true;
    localStorage.setItem('kopi-demo-db-v1', JSON.stringify(db));
  });
  await page.getByTestId('cart-bar').click();
  await page.getByTestId('pickup-name').fill('Aisyah');
  await page.getByTestId('cart-issues').waitFor();
  await page.getByTestId('toast').waitFor({ state: 'detached' });
  await shot('4-cart-sold-out-flagged');
  await page.getByTestId('line-remove').click();

  await page.getByTestId('pay').click();
  await page.getByTestId('mock-progress').waitFor();
  await shot('5-tng-opening-app');
  await page.getByTestId('mock-fail').click();
  await page.getByTestId('mock-failed').waitFor();
  await shot('6-payment-failed');
  await page.getByTestId('mock-retry').click();
  await page.getByTestId('mock-pay').click();
  await page.getByTestId('order-no').waitFor();
  await shot('7-status-received');

  const staff = await context.newPage();
  await staff.goto('/staff');
  await staff.getByLabel('Email').fill('owner@demo.test');
  await staff.getByLabel('Password').fill('demo');
  await staff.getByRole('button', { name: 'Sign in' }).click();
  await staff.locator('[data-order-no="A013"]').getByTestId('advance').click();
  await staff.getByRole('tab', { name: /Preparing/ }).click();
  await staff.locator('[data-order-no="A013"]').getByTestId('advance').click();
  await page.bringToFront();
  await page.getByTestId('ready-banner').waitFor({ timeout: 12_000 });
  await shot('8-status-ready');
});
