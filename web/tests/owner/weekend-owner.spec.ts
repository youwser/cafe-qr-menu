/**
 * Weekend batch (owner iPad, DEMO build): W1 the "Popular" star in the Menu tab ·
 * W9 board cards glide to their new place · W10 Undo slides the card back ·
 * W11 sliding highlight under the active tab · W12 swipe down closes the cash sheet.
 * Seed (today): A010 Hafiz, A011 Walk-in, A012 Siti received · A008, A009 preparing.
 */
import { DEMO_URL, expect, signIn, test } from './helpers.ts';

test('W1 the owner stars an item for the customer "Popular" row (with Undo)', async ({ page }) => {
  await signIn(page, { path: '/staff/menu' });
  const star = (id: string) => page.getByTestId(`featured-${id}`);
  await expect(star('latte')).toHaveAttribute('aria-pressed', 'true');
  await expect(star('mocha')).toHaveAttribute('aria-pressed', 'false');
  await expect(star('mocha')).toHaveAccessibleName('Mocha: show in Popular');
  await expect(page.getByTestId('popular-hint')).toContainText('5 in Popular');
  const box = (await star('mocha').boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);

  await star('mocha').click();
  await expect(star('mocha')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('toast')).toContainText('Mocha added to Popular');
  await expect(page.getByTestId('popular-hint')).toContainText('6 in Popular');

  await star('latte').click();
  await expect(page.getByTestId('toast')).toContainText('Latte removed from Popular');
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click();
  await expect(star('latte')).toHaveAttribute('aria-pressed', 'true');

  // the customer menu (same demo data) follows
  await page.goto(`${DEMO_URL}/`);
  await expect(page.getByTestId('popular-item')).toHaveCount(6);
  const ids = await page
    .getByTestId('popular')
    .getByTestId('popular-item')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-popular-id')));
  expect(ids).toEqual(['americano', 'latte', 'mocha', 'kopio', 'tehtarik', 'croissant']);
});
