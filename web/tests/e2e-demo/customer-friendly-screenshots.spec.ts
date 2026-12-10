import { expect, test } from '@playwright/test';

// Friendly-UI review screenshots (iPhone 13). Only runs when REVIEW_DIR is set:
//   REVIEW_DIR=/path npm run test:e2e:demo -- --project=iphone-13 customer-friendly-screenshots
// The broken-picture screenshot comes from the UX suite (tests/ux/friendly.customer.ux.spec.ts).
const dir = process.env.REVIEW_DIR;

test('friendly UI review screenshots', async ({ page }, info) => {
  test.skip(!dir || info.project.name !== 'iphone-13', 'set REVIEW_DIR');
  const shot = async (name: string) => {
    await page.waitForTimeout(450); // let entrance motion settle
    await page.screenshot({ path: `${dir}/${name}.png` });
  };
  const item = (id: string) => page.locator(`li[data-item-id="${id}"]`);

  await page.goto('/cart');
  await expect(page.getByTestId('cart-empty')).toBeVisible();
  await shot('5-empty-cart');

  await page.goto('/');
  await expect(page.getByTestId('hint-menu')).toBeVisible();
  await shot('1-menu-with-hint');

  await item('latte').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  await sheet.getByRole('radio', { name: /^Iced/ }).check();
  await sheet.getByRole('radio', { name: /^Large/ }).check();
  await shot('2-item-page');
  await sheet.getByTestId('item-add').click();
  await expect(page.getByTestId('toast')).toHaveText('Added Latte · Iced, Large');
  await shot('2b-menu-added-toast');

  await page.getByTestId('cart-bar').click();
  await page.getByTestId('pickup-name').fill('Aisyah');
  await page.getByTestId('pickup-name').blur();
  await page.getByTestId('toast').waitFor({ state: 'detached' });
  await shot('3-cart-with-steps');

  await page.getByTestId('pay').click();
  await page.getByTestId('mock-pay').click();
  await expect(page.getByTestId('do-now')).toBeVisible();
  await shot('4-status');
});
