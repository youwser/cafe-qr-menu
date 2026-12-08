import { expect, test } from '@playwright/test';

// Smoke tests that need no backend: the app shell, routing (SPA fallback),
// i18n strings and mobile layout. Backend flows are covered by the DB tests.

test('customer menu shell renders on the device without horizontal scroll', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Kopi Kinari');
  await expect(page.getByText('Takeaway only')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
});

test('deep links resolve through the SPA fallback', async ({ page }) => {
  await page.goto('/order/not-a-real-token');
  await expect(page.getByTestId('order-not-found')).toBeVisible();
});

test('staff area shows the owner sign-in form', async ({ page }) => {
  await page.goto('/staff');
  const form = page.getByTestId('staff-login');
  await expect(form).toBeVisible();
  await expect(form.getByLabel('Email')).toBeVisible();
  await expect(form.getByLabel('Password')).toBeVisible();
});
