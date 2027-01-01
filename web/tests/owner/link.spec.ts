/** What the owner saves on Menu is what customers see and pay (demo build, one browser). */
import { expect, test } from '@playwright/test';

test('owner edits an extra, the hours and the shop: the customer app follows', async ({ page }) => {
  await page.goto('/staff');
  await page.locator('#staff-email').fill('owner@example.com');
  await page.locator('#staff-pw').fill('demo');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-new')).toBeVisible();
  // through the stored demo data, as the adapter writes it (the forms have their own tests)
  await page.evaluate(() => {
    const key = 'kopi-demo-db-v1';
    const db = JSON.parse(localStorage[key]!);
    const latte = db.items.find((i: { id: string }) => i.id === 'latte');
    Object.assign(latte, { name: 'Aunty Latte', price_sen: 1350 });
    db.shop = {
      online_hours: { '1': null, '2': null, '3': null, '4': null, '5': null, '6': null, '7': null },
      opening_hours: null,
      location: 'Taman Test',
      location_url: null,
      contact_phone: null
    };
    localStorage[key] = JSON.stringify(db);
  });
  await page.goto('/');
  await expect(page.getByText('Aunty Latte').first()).toBeVisible();
  await expect(page.getByText('13.50').first()).toBeVisible();
  await expect(page.getByTestId('closed-banner').first()).toBeVisible();
});

test('cash order on a phone: Create order is always in reach', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/staff');
  await page.locator('#staff-email').fill('owner@example.com');
  await page.locator('#staff-pw').fill('demo');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('shift-sold-out')).toContainText('Almond Croissant');
  await page.getByTestId('shift-prompt-start').click();
  await page.getByTestId('new-cash-order').click();
  await page.getByTestId('cash-sheet').locator('[data-item-id="croissant"]').click();
  await expect(page.getByTestId('cash-create')).toBeInViewport({ ratio: 1 });
  await page.getByTestId('cash-create').click();
  await expect(page.getByTestId('cash-sheet')).toBeHidden();
});
