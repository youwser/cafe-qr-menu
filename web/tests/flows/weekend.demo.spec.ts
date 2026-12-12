/**
 * Weekend batch A (customer side, DEMO build):
 *   W1 Popular row (menu_items.featured) · W2 one-tap Add / Customise · W3 skeleton menu ·
 *   W4 cached menu (stale-while-revalidate) · W5 add / ready feedback · W6 slide direction ·
 *   W7 shorter exits · W8 swipe down to close the item sheet.
 * Seed: Kopi-O, Latte, Americano, Teh Tarik and Butter Croissant are featured.
 */
import { expect, test } from '@playwright/test';
import { editDb, item, openMenu } from './helpers.ts';

const popular = (page: import('@playwright/test').Page) => page.getByTestId('popular');
const pcard = (page: import('@playwright/test').Page, id: string) =>
  popular(page).locator(`[data-popular-id="${id}"]`);

test.describe('W1 Popular row', () => {
  test('shows the five featured items, in menu order, above the category tabs', async ({
    page
  }) => {
    await openMenu(page);
    await expect(popular(page)).toBeVisible();
    await expect(popular(page).getByRole('heading', { name: 'Popular' })).toBeVisible();
    const ids = await popular(page)
      .getByTestId('popular-item')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-popular-id')));
    expect(ids).toEqual(['americano', 'latte', 'kopio', 'tehtarik', 'croissant']);
    const rowBottom = (await popular(page).boundingBox())!;
    const tabsTop = (await page.getByTestId('cat-tabs').boundingBox())!;
    expect(rowBottom.y + rowBottom.height).toBeLessThanOrEqual(tabsTop.y + 1);
    await expect(pcard(page, 'latte')).toContainText('Latte');
    await expect(pcard(page, 'latte')).toContainText('RM 12.00');
  });

  test('tapping a card opens that item', async ({ page }) => {
    await openMenu(page);
    await pcard(page, 'kopio')
      .getByRole('button', { name: /Kopi-O/ })
      .first()
      .click();
    await expect(page.getByTestId('item-sheet')).toBeVisible();
    await expect(page.locator('#item-sheet-title')).toHaveText('Kopi-O');
  });

  test('is hidden when nothing is featured, leaves sold-out items out, steps aside while searching', async ({
    page
  }) => {
    await openMenu(page);
    await editDb(page, `db.items.find((i) => i.id === 'latte').sold_out = true;`);
    await page.reload();
    await expect(item(page, 'latte')).toBeVisible();
    await expect(pcard(page, 'latte')).toHaveCount(0);
    await expect(pcard(page, 'kopio')).toBeVisible();

    await page.getByRole('searchbox').fill('kopi');
    await expect(popular(page)).toHaveCount(0);
    await page.getByRole('searchbox').fill('');
    await expect(popular(page)).toBeVisible();

    await editDb(page, `for (const i of db.items) i.featured = false;`);
    await page.reload();
    await expect(item(page, 'latte')).toBeVisible();
    await expect(popular(page)).toHaveCount(0);
  });
});
