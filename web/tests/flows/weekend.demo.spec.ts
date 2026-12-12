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

test.describe('W2 one-tap Add and Customise on Popular items', () => {
  test('Add puts the item in the order with its default options, in one tap', async ({ page }) => {
    await openMenu(page);
    const add = pcard(page, 'latte').getByTestId('popular-add');
    await expect(add).toHaveAccessibleName('Add Latte');
    await add.click();
    await expect(page.getByTestId('toast')).toContainText('Added Latte');
    await expect(page.getByTestId('cart-bar-count')).toHaveText('1');
    await expect(page.getByTestId('cart-bar-total')).toHaveText('RM 12.00');
    await expect(page.getByTestId('item-sheet')).toBeHidden();
    // no-options item too
    await pcard(page, 'croissant').getByTestId('popular-add').click();
    await expect(page.getByTestId('cart-bar-count')).toHaveText('2');
    await page.getByTestId('cart-bar').click();
    const latte = page.getByTestId('cart-line').filter({ hasText: 'Latte' });
    await expect(latte).toContainText('Hot');
    await expect(latte).toContainText('RM 12.00');
    await expect(
      page.getByTestId('cart-line').filter({ hasText: 'Butter Croissant' })
    ).toBeVisible();
  });

  test('Customise opens the item page with the defaults picked; no Customise without options', async ({
    page
  }) => {
    await openMenu(page);
    const cust = pcard(page, 'americano').getByTestId('popular-customise');
    await expect(cust).toHaveAccessibleName('Customise Americano');
    await cust.click();
    const sheet = page.getByTestId('item-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.locator('#item-sheet-title')).toHaveText('Americano');
    await expect(sheet.locator('input[name=temp][value=hot]')).toBeChecked();
    await expect(sheet.locator('input[name=size][value=regular]')).toBeChecked();
    await expect(sheet.locator('input[name=sugar][value="100"]')).toBeChecked();
    await sheet.locator('label:has(input[value=iced])').click();
    await sheet.getByTestId('item-add').click();
    await expect(page.getByTestId('toast')).toContainText('Americano');
    await expect(page.getByTestId('cart-bar-total')).toHaveText('RM 10.00');
    await expect(pcard(page, 'croissant').getByTestId('popular-customise')).toHaveCount(0);
    for (const b of await popular(page).getByRole('button').all()) {
      const box = (await b.boundingBox())!;
      expect(Math.min(box.width, box.height), await b.innerText()).toBeGreaterThanOrEqual(44);
    }
  });

  test('while online ordering is paused the cards can be opened, not added', async ({ page }) => {
    await openMenu(page);
    await editDb(page, `db.settings.onlinePaused = true;`);
    await page.reload();
    await expect(page.getByTestId('paused-banner')).toBeVisible();
    await expect(pcard(page, 'latte')).toBeVisible();
    await expect(popular(page).getByTestId('popular-add')).toHaveCount(0);
    await expect(popular(page).getByTestId('popular-customise')).toHaveCount(0);
    await pcard(page, 'latte').getByRole('button', { name: /Latte/ }).click();
    await expect(page.getByTestId('sheet-paused')).toBeVisible();
  });
});
