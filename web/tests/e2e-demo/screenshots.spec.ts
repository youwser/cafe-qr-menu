import { test } from '@playwright/test';

// Review screenshots (iPad landscape), one per mockup artboard. Only runs when
// SCREENSHOT_DIR is set:
//   SCREENSHOT_DIR=/path npm run test:e2e:demo -- --project=ipad-landscape screenshots
const dir = process.env.SCREENSHOT_DIR;

test('review screenshots', async ({ page }, info) => {
  test.skip(!dir || info.project.name !== 'ipad-landscape', 'set SCREENSHOT_DIR');
  const shot = async (name: string) => {
    await page.waitForTimeout(800); // let entrance animations settle
    await page.screenshot({ path: `${dir}/${name}.png` });
  };

  await page.goto('/staff');
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password', { exact: true }).fill('demo');
  await shot('1-login');
  await page.getByRole('button', { name: 'Sign in' }).click();
  const prompt = page.getByRole('dialog', { name: 'Start your shift' });
  await prompt.waitFor();
  await shot('2-start-shift');
  await prompt.getByRole('button', { name: 'Not now' }).click();
  await page.getByTestId('start-shift').click();
  await page.getByTestId('shift-on').waitFor();
  await shot('3-board');

  await page.getByTestId('new-cash-order').click();
  await page.locator('[data-item-id="croissant"]').click();
  await page.locator('[data-item-id="americano"]').click();
  await page.getByTestId('opt-add').click();
  await page.locator('[data-item-id="latte"]').click();
  const panel = page.getByTestId('option-panel');
  await panel.getByRole('radio', { name: /^Iced/ }).check();
  await page.getByTestId('cash-name').fill('Walk-in');
  await shot('4-cash-order');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByTestId('cash-sheet').waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: 'Drop connection' }).click();
  await page.getByTestId('reconnecting').waitFor();
  await page.getByTestId('tab-preparing').click();
  await shot('5-reconnecting');
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await page.getByTestId('reconnecting').waitFor({ state: 'detached' });

  await page.getByTestId('tab-new').click();
  await page.locator('[data-order-no="A012"]').getByTestId('card-more').click(); // Q14
  await page
    .locator('[data-order-no="A012"]')
    .getByRole('button', { name: 'Cancel order' })
    .click();
  await page.getByRole('dialog', { name: 'Cancel A012?' }).waitFor();
  await shot('6-cancel-dialog');
  await page.getByRole('button', { name: 'Keep order' }).click();

  await page.getByRole('link', { name: 'Menu' }).click();
  await page.getByTestId('pause-panel').waitFor();
  await shot('7-menu');
  await page.getByTestId('pause-switch').click();
  await page.getByRole('button', { name: 'Pause online orders' }).click();
  await page.waitForTimeout(700); // tap guard
  await page.getByTestId('soldout-latte').click();
  await shot('8-menu-paused');
  await page.getByTestId('pause-switch').click();

  await page.getByRole('link', { name: 'Sales' }).click();
  await page.getByTestId('kpis').waitFor();
  await shot('9-sales');
});
