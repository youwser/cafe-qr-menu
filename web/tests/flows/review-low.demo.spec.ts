/** The outside review's low findings (L2–L7), demo build. */
import { expect, test } from '@playwright/test';
import { fillName, item, noSideways, openMenu, quickAdd, toCart } from './helpers.ts';

test('L2: every unfinished order on the phone can be reached from the menu', async ({ page }) => {
  // two different baskets: the same one again would ask "Order the same again?"
  for (const [name, id, what] of [
    ['Aiman', 'croissant', 'Butter Croissant'],
    ['Mei', 'currypuff', 'Curry Puff']
  ]) {
    await openMenu(page);
    await quickAdd(page, id!, what!);
    await toCart(page);
    await fillName(page, name!);
    await page.getByTestId('pay').click();
    await page.getByTestId('mock-pay').click();
    await expect(page.getByTestId('order-status')).toHaveAttribute('data-status', 'received');
  }
  await openMenu(page);
  const pills = page.getByTestId('order-pill');
  await expect(pills).toHaveCount(2);
  for (const pill of await pills.all()) {
    expect((await pill.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await noSideways(page);
  await pills.nth(1).click();
  await expect(page.getByTestId('order-status')).toContainText('Got it, Aiman');
});

test('L3: the status page says it must stay open', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await expect(page.getByTestId('pay-next')).toContainText('Keep the order page open');
  await fillName(page, 'Aiman');
  await page.getByTestId('pay').click();
  await page.getByTestId('mock-pay').click();
  await expect(page.getByTestId('do-now')).toHaveText('Keep this page open — we’ll show Ready.');
  await expect(page.getByTestId('order-status')).toContainText('can’t notify you');
});

test('L4: search finds drinks the way people say them', async ({ page }) => {
  await openMenu(page);
  const box = page.getByRole('searchbox');
  await box.fill('ice latte');
  await expect(item(page, 'latte')).toBeVisible();
  await box.fill('teh ais');
  await expect(item(page, 'tehtarik')).toBeVisible();
  await expect(item(page, 'latte')).toHaveCount(0);
});

test('L5: the extra shot is in Malay', async ({ page }) => {
  await openMenu(page);
  await page.getByTestId('lang-select').selectOption('ms');
  await item(page, 'latte').locator('.item__main').click();
  await expect(page.getByTestId('item-sheet')).toContainText('Syot tambahan');
});

test('L6: the other way to pay is one tap from the pinned bar', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  const bar = page.getByTestId('bottom-bar');
  const swap = page.getByTestId('pay-switch');
  await expect(swap).toHaveText('Use DuitNow');
  expect((await swap.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // the docked "Added" toast is not part of the bar
  await expect(bar.getByTestId('toast')).toHaveCount(0);
  const height = (await bar.boundingBox())!.height;
  // no taller than total + Pay alone
  await swap.evaluate((el) => (el.style.display = 'none'));
  expect((await bar.boundingBox())!.height).toBeCloseTo(height, 0);
  await swap.evaluate((el) => (el.style.display = ''));
  await page.screenshot({ path: '/tmp/cust/l6.png' });
  const payAt = (await page.getByTestId('pay').boundingBox())!;
  await swap.click();
  await expect(page.getByTestId('pay')).toContainText('DuitNow');
  await expect(page.getByTestId('pay-duitnow')).toBeChecked();
  await expect(swap).toHaveText('Use Touch ’n Go');
  // one line of help appears above; Pay does not move under the finger
  await expect(page.getByTestId('duitnow-hint')).toBeVisible();
  expect((await page.getByTestId('duitnow-hint').boundingBox())!.height).toBeLessThan(30);
  expect((await page.getByTestId('pay').boundingBox())!.y).toBeCloseTo(payAt.y, 0);
});

test('L7: quantity says why it stops at 20', async ({ page }) => {
  await openMenu(page);
  await item(page, 'latte').locator('.item__main').click();
  await expect(page.getByTestId('qty-max')).toHaveCount(0);
  for (let i = 1; i < 20; i++) await page.getByTestId('item-qty-more').click();
  await expect(page.getByTestId('qty-max')).toContainText('20');
  await expect(page.getByTestId('item-add')).toBeInViewport();
});

test('L7: the option sheet shows choices on a short sideways phone', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 320 });
  await openMenu(page);
  await item(page, 'latte').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  await expect(sheet.getByRole('heading', { name: 'Latte' })).toBeInViewport();
  await expect(sheet.getByText('Contains:')).toBeInViewport();
});
