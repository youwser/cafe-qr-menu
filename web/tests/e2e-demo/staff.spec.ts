import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

// Staff iPad app against the in-memory DEMO build (no backend). Seed: A001..A012 today,
// New = Hafiz (A010), Walk-in (A011, unpaid cash), Siti (A012). Almond Croissant sold out.

async function signIn(page: Page) {
  await page.goto('/staff');
  await expect(page).toHaveURL(/\/staff\/login\?next=%2Fstaff$/);
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/staff$/);
  // The board opens with the "Start your shift" prompt; these tests run with the shift off.
  const prompt = page.getByRole('dialog', { name: 'Start your shift' });
  await expect(prompt).toBeVisible();
  await prompt.getByRole('button', { name: 'Not now' }).click();
  await expect(prompt).toBeHidden();
  await expect(page.getByTestId('conn-state')).toHaveAttribute('data-state', 'live');
}

const card = (page: Page, no: string) => page.locator(`[data-order-no="${no}"]`);

test('owner pages look like the owner’s, and are never indexed', async ({ page, request }) => {
  await page.goto('/staff/login');
  await expect(page).toHaveTitle('Demo · Kopi Kinari — Owner');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Owner sign-in');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex,nofollow');
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toMatch(/^Disallow: \/staff$/m);
});

test('login gate: redirects, shows DEMO, and returns to login when the session expires', async ({
  page
}) => {
  await page.goto('/staff/menu');
  await expect(page).toHaveURL(/\/staff\/login\?next=%2Fstaff%2Fmenu$/);
  await expect(page.getByTestId('demo-tag')).toBeVisible();
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/staff\/menu$/); // back to where we were going
  await expect(page.getByTestId('demo-tag').first()).toBeVisible();

  await page.getByRole('button', { name: 'Expire session' }).click();
  await expect(page).toHaveURL(/\/staff\/login/);
  await expect(page.getByRole('alert')).toHaveText('Your session ended. Please sign in again.');
});

test('new cash order with drink options: running total, unpaid, mark paid', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('new-cash-order').click();
  const sheet = page.getByTestId('cash-sheet');
  await expect(sheet).toBeVisible();

  // Sold-out items cannot be added
  await expect(sheet.locator('[data-item-id="almond"]')).toBeDisabled();

  // Latte with options: iced (+1), large (+2), 50% sugar, oat milk (+2), qty 2, note
  await sheet.getByTestId('cash-search').fill('latte');
  await sheet.locator('[data-item-id="latte"]').click();
  const panel = sheet.getByTestId('option-panel');
  await panel.getByRole('radio', { name: /^Iced/ }).check();
  await panel.getByRole('radio', { name: /^Large/ }).check();
  await panel.getByRole('radio', { name: 'Less sugar' }).check();
  await panel.getByRole('checkbox', { name: /^Oat milk/ }).check();
  await panel.getByPlaceholder('e.g. Less ice').fill('less ice');
  await panel.getByRole('button', { name: 'One more Latte' }).click();
  await expect(panel.getByTestId('opt-add')).toHaveText('Add to ticket · RM 34.00');
  await panel.getByTestId('opt-add').click();

  // Croissant: no options, one tap
  await sheet.getByTestId('cash-search').fill('');
  await sheet.locator('[data-item-id="croissant"]').click();
  await expect(sheet.getByTestId('option-panel')).toHaveCount(0);

  const lines = sheet.getByTestId('ticket-lines');
  await expect(lines).toContainText('Iced · Large · Less sugar · + Oat milk');
  await expect(lines).toContainText('“less ice”');
  await expect(sheet.getByTestId('cash-total')).toHaveText('RM 42.00');

  await sheet.getByTestId('cash-name').fill('Ahmad');
  await sheet.getByTestId('cash-note').fill('At the window');
  await sheet.getByTestId('cash-received').uncheck();
  await sheet.getByTestId('cash-create').click();

  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('toast')).toContainText('#A013 created · RM 42.00 · Not paid');
  const c = card(page, 'A013');
  await expect(c).toContainText('Ahmad');
  await expect(c).toContainText('RM 42.00');
  await expect(c).toContainText('“At the window”');
  await expect(c.getByTestId('pay-badge')).toHaveText('Not paid · Cash');
  await c.getByRole('button', { name: 'Mark paid' }).click();
  await page.getByRole('button', { name: /Yes, I have RM/ }).click();
  await expect(c.getByTestId('pay-badge')).toHaveText('Paid · Cash');
  await expect(c.getByRole('button', { name: 'Mark paid' })).toHaveCount(0);
});

test('advance through every status with undo', async ({ page }) => {
  await signIn(page);
  await expect(page.getByTestId('count-new')).toHaveText('3');
  const hafiz = card(page, 'A010');
  await expect(hafiz).toContainText('Kopi Peng');

  await hafiz.getByTestId('advance').click();
  await expect(page.getByTestId('toast')).toContainText('#A010 moved to Preparing');
  await expect(page.getByTestId('count-new')).toHaveText('2');
  // offered twice: in the card's held place and in the toast
  await expect(page.getByTestId('held-undo')).toBeVisible();
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('toast')).toContainText('#A010 moved back to Received');
  await expect(page.getByTestId('count-new')).toHaveText('3');
  await expect(hafiz).toBeVisible();

  await hafiz.getByTestId('advance').click(); // -> preparing
  await page.getByTestId('tab-preparing').click();
  await expect(hafiz.getByTestId('advance')).toHaveText('Mark ready');
  await hafiz.getByTestId('advance').click(); // -> ready
  await page.getByTestId('tab-ready').click();
  await hafiz.getByTestId('advance').click(); // -> collected
  await page.getByTestId('tab-done').click();
  await expect(page.getByTestId('order-card').first()).toHaveAttribute('data-order-no', 'A010'); // newest first
  await expect(hafiz).toContainText('Collected');
});

test('cancel a paid online order with a confirm step', async ({ page }) => {
  await signIn(page);
  const siti = card(page, 'A012');
  await siti.getByTestId('card-more').click(); // Cancel lives in More (Q14)
  await siti.getByRole('button', { name: 'Cancel order' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel A012?' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('cancel-text')).toContainText(
    'Refund the RM 43.00 in your payment gateway dashboard'
  );
  await dialog.getByRole('button', { name: 'Keep order' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId('count-new')).toHaveText('3');

  await siti.getByTestId('card-more').click(); // Cancel lives in More (Q14)
  await siti.getByRole('button', { name: 'Cancel order' }).click();
  await dialog.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByTestId('toast')).toContainText('#A012 cancelled');
  await expect(page.getByTestId('count-new')).toHaveText('2');
  await page.getByTestId('tab-done').click();
  await expect(siti).toContainText('Cancelled');
});

test('sold-out switch disables the item in the cash order', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Menu' }).click();
  const sw = page.getByTestId('soldout-latte');
  await expect(sw).toHaveAttribute('aria-checked', 'true');
  await sw.click();
  await expect(sw).toHaveAttribute('aria-checked', 'false');
  await expect(sw).toHaveText('Sold out');
  await expect(page.getByTestId('soldout-almond')).toHaveAttribute('aria-checked', 'false');

  await page.getByRole('link', { name: 'Orders' }).click();
  await page.getByTestId('new-cash-order').click();
  await expect(page.getByTestId('cash-sheet').locator('[data-item-id="latte"]')).toBeDisabled();
});

test('pause online orders switch shows a clear paused state', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Menu' }).click();
  const panel = page.getByTestId('pause-panel');
  await expect(panel).toHaveAttribute('data-paused', 'false');
  await expect(panel).toContainText('Customers can order and pay from the QR menu.');
  await page.getByTestId('pause-switch').click();
  await page
    .getByRole('dialog', { name: 'Pause online orders?' })
    .getByRole('button', { name: 'Pause online orders' })
    .click();
  await expect(panel).toHaveAttribute('data-paused', 'true');
  await expect(page.getByTestId('pause-switch')).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByTestId('pause-switch')).toHaveText('Paused');
  await expect(panel).toContainText('Paused');
  await expect(panel).toContainText(
    "Customers can browse the menu but can't pay or place orders. Cash orders still work here."
  );
  // cash orders still work while paused
  await page.getByRole('link', { name: 'Orders' }).click();
  await page.getByTestId('new-cash-order').click();
  await expect(page.getByTestId('cash-sheet')).toContainText('Online ordering is paused');
  await page.getByTestId('cash-sheet').locator('[data-item-id="croissant"]').click();
  await page.getByTestId('cash-create').click();
  await expect(page.getByTestId('toast')).toContainText('#A013 created · RM 8.00');
});

test('reconnect banner; orders missed while offline appear after reconnecting', async ({
  page
}) => {
  await signIn(page);
  await expect(page.getByTestId('reconnecting')).toHaveCount(0);
  await page.getByRole('button', { name: 'Drop connection' }).click();
  await expect(page.getByTestId('reconnecting')).toContainText('Reconnecting…');
  await expect(page.getByTestId('conn-state')).toHaveText('Offline');

  await page.getByRole('button', { name: 'Simulate online order' }).click(); // event is missed
  await expect(page.getByTestId('count-new')).toHaveText('3');

  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(page.getByTestId('reconnecting')).toHaveCount(0);
  await expect(page.getByTestId('conn-state')).toHaveText('Live');
  await expect(page.getByTestId('count-new')).toHaveText('4'); // refetched on reconnect
  await expect(card(page, 'A013')).toBeVisible();
});

test('CSV export downloads today’s orders', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Sales' }).click();
  await expect(page.getByTestId('kpi-orders')).toHaveText('11'); // 12 minus 1 cancelled
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-csv').click()
  ]);
  expect(download.suggestedFilename()).toMatch(/^orders-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync((await download.path())!, 'utf8');
  expect(csv.startsWith('﻿Business date,Order no,Time,Status')).toBe(true);
  expect(csv).toContain(',A001,');
  expect(csv).toContain(',A012,');
  expect(csv).toContain('Cancelled');
  await expect(page.getByTestId('toast')).toContainText('Exported 12 orders');
});

test('touch targets are at least 48px on the board', async ({ page }) => {
  await signIn(page);
  const sizes = await page
    .locator('main button:visible, nav a:visible')
    .evaluateAll((els) =>
      els.map((e) => [e.textContent?.trim(), e.getBoundingClientRect().height])
    );
  for (const [label, h] of sizes) expect(h as number, String(label)).toBeGreaterThanOrEqual(48);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
