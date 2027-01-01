/**
 * Inspector review qc3, owner iPad (DEMO build, landscape + portrait):
 * #6 Ready tab: the button says "Mark collected"; the To make strip only shows where
 * drinks are still to be made (New, Preparing).
 */
import { card, expect, signIn, test } from './helpers.ts';

test('QC3-6 Ready tab: "Mark collected"; To make only on New and Preparing', async ({ page }) => {
  await signIn(page);
  const strip = page.getByTestId('to-make');
  await expect(strip).toBeVisible(); // New
  await page.getByTestId('tab-preparing').click();
  await expect(strip).toBeVisible();

  // move A010 through to Ready so the Ready tab has a card of ours
  await page.getByTestId('tab-new').click();
  await card(page, 'A010').getByTestId('advance').click();
  await page.getByTestId('tab-preparing').click();
  await page.waitForTimeout(600); // a separate tap
  await card(page, 'A010').getByTestId('advance').click();

  await page.getByTestId('tab-ready').click();
  await expect(strip).toHaveCount(0);
  const c = card(page, 'A010');
  await expect(c.getByTestId('advance')).toHaveText('Mark collected');
  await page.getByTestId('tab-done').click();
  await expect(strip).toHaveCount(0);

  await page.getByTestId('tab-ready').click();
  await c.getByTestId('advance').click();
  await page.getByTestId('tab-done').click();
  await expect(c).toBeVisible();
  await expect(c).toContainText('Collected');
});
