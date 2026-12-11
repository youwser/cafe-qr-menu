import { card, expect, signIn, test } from '../owner/helpers.ts';
import { scan } from './axe.ts';

// A11Y-S: axe scan of every staff (owner iPad) screen and dialog (demo build, landscape).

test('A11Y-S1 sign-in: empty, error, session ended', async ({ page }) => {
  await page.goto('/staff/login');
  await expect(page.getByRole('heading', { name: 'Owner sign-in' })).toBeVisible();
  await scan(page, 'login');
  await signIn(page);
  await page.getByRole('button', { name: 'Expire session' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await scan(page, 'login: session ended');
});

test('A11Y-S2 board: shift prompt, every tab, reconnecting banner, shift on', async ({ page }) => {
  await signIn(page, { shift: 'keep' });
  await expect(page.getByRole('dialog', { name: 'Start your shift' })).toBeVisible();
  await scan(page, 'start-shift dialog');
  await page.getByRole('button', { name: 'Not now' }).click();
  for (const tab of ['new', 'preparing', 'ready', 'done']) {
    await page.getByTestId(`tab-${tab}`).click();
    await scan(page, `board ${tab}`);
  }
  await page.getByTestId('tab-new').click();
  await card(page, 'A010').getByTestId('advance').click();
  await expect(page.getByTestId('toast')).toBeVisible();
  await scan(page, 'board with undo toast');
  await page.getByRole('button', { name: 'Drop connection' }).click();
  await expect(page.getByTestId('reconnecting')).toBeVisible();
  await scan(page, 'board reconnecting');
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await page.getByTestId('start-shift').click();
  await expect(page.getByTestId('shift-on')).toBeVisible();
  await scan(page, 'board shift on');
});

test('A11Y-S3 cash order sheet, option panel, cancel dialog', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('new-cash-order').click();
  const sheet = page.getByTestId('cash-sheet');
  await expect(sheet).toBeVisible();
  await scan(page, 'cash sheet');
  await sheet.locator('[data-item-id="latte"]').click();
  await expect(sheet.getByTestId('option-panel')).toBeVisible();
  await scan(page, 'option panel');
  await sheet.getByTestId('option-panel').getByTestId('opt-add').click();
  await sheet.getByTestId('cash-received').uncheck();
  await scan(page, 'cash sheet with ticket');
  await sheet.getByTestId('cash-create').click();
  await expect(sheet).toBeHidden();
  await scan(page, 'board with unpaid cash order');
  await card(page, 'A012').getByTestId('card-more').click(); // Cancel lives in More (Q14)
  await card(page, 'A012').getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByRole('dialog', { name: 'Cancel A012?' })).toBeVisible();
  await scan(page, 'cancel dialog');
});

test('A11Y-S4 sales (today, another day) and menu (sold out, paused)', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Sales' }).click();
  await expect(page.getByTestId('kpi-sales')).toBeVisible();
  await scan(page, 'sales today');
  await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(page.getByTestId('kpi-orders')).toHaveText('0');
  await scan(page, 'sales empty day');
  await page.getByRole('link', { name: 'Menu' }).click();
  await expect(page.getByTestId('pause-panel')).toBeVisible();
  await scan(page, 'menu page');
  await page.getByTestId('pause-switch').click();
  const confirm = page.getByRole('dialog', { name: 'Pause online orders?' });
  await scan(page, 'pause confirmation');
  await confirm.getByRole('button', { name: 'Pause online orders' }).click();
  await page.waitForTimeout(700); // tap guard: a separate tap
  await page.getByTestId('soldout-latte').click();
  await expect(page.getByTestId('pause-panel')).toHaveAttribute('data-paused', 'true');
  await scan(page, 'menu page paused + sold out');
});
