import type { Page } from '@playwright/test';
import { expect, test } from '../owner/helpers.ts';

// A11Y-K: a whole order placed with the keyboard only (Tab / Shift+Tab / arrows / Space /
// Enter / typing): no mouse, no programmatic clicks. Every element we stop on must show
// a visible focus indicator (:focus-visible), and nothing may trap focus.

const MAX_TABS = 120;

/** Press Tab until the focused element matches `selector`; returns the number of presses. */
async function tabTo(page: Page, selector: string, what: string): Promise<number> {
  for (let i = 1; i <= MAX_TABS; i++) {
    await page.keyboard.press('Tab');
    const hit = await page.evaluate((sel) => !!document.activeElement?.matches(sel), selector);
    if (hit) {
      const visible = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement;
        const cs = getComputedStyle(el);
        const ring =
          (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) ||
          cs.boxShadow !== 'none';
        if (ring) return el.matches(':focus-visible');
        // Text fields here show focus by a border colour change (WCAG 2.4.7 AA allows it).
        const focused = cs.borderColor;
        el.blur();
        const blurred = getComputedStyle(el).borderColor;
        el.focus();
        return focused !== blurred;
      });
      expect(visible, `${what}: visible focus indicator`).toBe(true);
      return i;
    }
  }
  throw new Error(`${what}: not reachable with Tab within ${MAX_TABS} presses (${selector})`);
}

test('A11Y-K1 keyboard only: iced latte with options + croissant, name, pay, status', async ({
  page
}) => {
  await page.goto('/');
  await expect(page.locator('li[data-item-id="latte"]')).toBeVisible();

  // Latte with options
  await tabTo(page, 'li[data-item-id="latte"] .item__main', 'Latte');
  await page.keyboard.press('Enter');
  const sheet = page.getByTestId('item-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Close' })).toBeFocused();
  const iced = sheet.getByRole('radio', { name: /^Iced/ });
  await tabTo(page, '[data-testid="item-sheet"] input[type="radio"]', 'temperature');
  for (let i = 0; i < 3 && !(await iced.isChecked()); i++) await page.keyboard.press('ArrowRight');
  await expect(iced).toBeChecked();
  await tabTo(page, '[data-testid="item-add"]', 'Add to order');
  await expect(page.getByTestId('item-add')).toHaveText(/RM 13\.00/);
  await page.keyboard.press('Enter');
  await expect(sheet).toBeHidden();

  // Croissant with the row's quick-add
  await tabTo(page, 'li[data-item-id="croissant"] [data-testid="quick-add"]', 'Croissant +');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('cart-bar-count')).toHaveText('2');

  // Cart
  await tabTo(page, '[data-testid="cart-bar"]', 'View order');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('cart-line')).toHaveCount(2);
  await tabTo(page, '[data-testid="pickup-name"]', 'pickup name');
  await page.keyboard.type('Kay');
  await tabTo(page, '[data-testid="pay"]', 'Pay');
  await expect(page.getByTestId('pay')).toHaveText('Pay RM 21.00 with Touch ’n Go');
  await page.keyboard.press('Enter');

  // Mock TNG
  await expect(page).toHaveURL(/\/pay\/mock\//);
  // wait for the page to render before tabbing: on a slow machine 120 Tab presses can be
  // over before the mock gateway has drawn its button (a flake, not an a11y problem)
  await expect(page.getByTestId('mock-pay')).toBeVisible();
  await tabTo(page, '[data-testid="mock-pay"]', 'Pay in the mock app');
  await page.keyboard.press('Enter');

  await expect(page).toHaveURL(/\/order\/[0-9a-f]{48}$/);
  await expect(page.getByTestId('order-no')).toHaveText('A013');
  await expect(page.getByTestId('order-total')).toHaveText('RM 21.00');
});

test('A11Y-K2 keyboard only: Escape closes the item sheet and focus returns to the item', async ({
  page
}) => {
  await page.goto('/');
  await tabTo(page, 'li[data-item-id="latte"] .item__main', 'Latte');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('item-sheet')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('item-sheet')).toBeHidden();
  await expect(page.locator('li[data-item-id="latte"] .item__main')).toBeFocused();
});
