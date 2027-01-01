import { expect, test } from '@playwright/test';
import { item } from './helpers.ts';

test('step numbers stay inside their circles at 200% text on an iPhone SE', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  await item(page, 'croissant').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await expect(page.getByTestId('steps')).toBeVisible();
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  const over = await page
    .getByTestId('steps')
    .locator('.n')
    .evaluateAll((els) =>
      els.map((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const text = range.getBoundingClientRect();
        const circle = el.getBoundingClientRect();
        return Math.max(
          circle.top - text.top,
          text.bottom - circle.bottom,
          circle.left - text.left
        );
      })
    );
  expect(over).toHaveLength(3);
  for (const px of over) expect(px).toBeLessThanOrEqual(1);
});
