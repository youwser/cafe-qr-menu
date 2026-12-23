/**
 * Policy pages against the production build: placeholders come from public.settings,
 * anything empty says "To be provided".
 */
import { expect, test } from '@playwright/test';
import { fakeBackend } from '../ux/fixtures.ts';

test('nothing set: placeholders say "To be provided"', async ({ page }) => {
  await fakeBackend(page);
  await page.goto('/legal/terms');
  const doc = page.getByTestId('policy');
  await expect(doc).toContainText('SSM registration no.: To be provided');
  await expect(doc).toContainText('Phone: To be provided');
  await expect(doc).toContainText('FPX online banking through our payment provider');
  await expect(doc).not.toContainText('{{');
  await page.getByTestId('lang-ms').click();
  await expect(doc).toContainText('Telefon: Akan dimaklumkan');
});

test('settings fill the placeholders', async ({ page }) => {
  await fakeBackend(page, {
    info: { contact_phone: '+60 12-345 6789', payment_gateway: 'HitPay' }
  });
  await page.goto('/legal/terms');
  const doc = page.getByTestId('policy');
  await expect(doc).toContainText('Phone: +60 12-345 6789');
  await expect(doc).toContainText('FPX online banking through HitPay');
  await page.getByTestId('lang-ms').click();
  await expect(doc).toContainText('FPX melalui HitPay');
});
