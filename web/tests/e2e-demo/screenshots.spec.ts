import { test } from '@playwright/test';

// Review screenshots (iPad landscape). Only runs when SCREENSHOT_DIR is set:
//   SCREENSHOT_DIR=/path npm run test:e2e:demo -- --project=ipad-landscape screenshots
const dir = process.env.SCREENSHOT_DIR;

test('review screenshots', async ({ page }, info) => {
  test.skip(!dir || info.project.name !== 'ipad-landscape', 'set SCREENSHOT_DIR');
  const shot = (name: string) => page.screenshot({ path: `${dir}/${name}.png` });

  await page.goto('/staff');
  await page.getByLabel('Email').fill('owner@demo.test');
  await shot('1-login');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByTestId('order-card').first().waitFor();
  await page.getByTestId('start-shift').click();
  await page.getByTestId('shift-on').waitFor();
  await page.waitForTimeout(300);
  await shot('2-board-new');

  await page.getByTestId('new-cash-order').click();
  await page.locator('[data-item-id="latte"]').click();
  const panel = page.getByTestId('option-panel');
  await panel.getByRole('radio', { name: /^Iced/ }).check();
  await panel.getByRole('radio', { name: /^Large/ }).check();
  await panel.getByRole('checkbox', { name: /^Oat milk/ }).check();
  await shot('3-cash-order-options');
  await panel.getByTestId('opt-add').click();
  await page.locator('[data-item-id="croissant"]').click();
  await page.locator('[data-item-id="currypuff"]').click();
  await page.locator('[data-item-id="currypuff"]').click();
  await page.getByTestId('cash-name').fill('Ahmad');
  await page.getByTestId('cash-received').uncheck();
  await shot('4-cash-order-ticket');
  await page.getByTestId('cash-create').click();
  await page.getByTestId('cash-sheet').waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: 'Drop connection' }).click();
  await page.getByTestId('reconnecting').waitFor();
  await page.waitForTimeout(200);
  await shot('5-board-reconnecting');
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await page.getByTestId('reconnecting').waitFor({ state: 'detached' });

  await page.getByRole('link', { name: 'Menu' }).click();
  await page.getByTestId('pause-switch').click();
  await page.getByTestId('soldout-latte').click();
  await shot('6-menu-paused');

  await page.getByRole('link', { name: 'Sales' }).click();
  await page.getByTestId('kpis').waitFor();
  await shot('7-sales');
});
