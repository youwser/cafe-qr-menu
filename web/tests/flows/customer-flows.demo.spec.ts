/**
 * Customer flows C1, C3–C6 (test plan section 2) on the DEMO build, iPhone 13 and
 * 360×640 Android. Payment itself is out of scope (C2/C7/C8): the mock Touch 'n Go
 * page is only used to get past the Pay step.
 */
import { expect, test } from '@playwright/test';
import {
  addWithOptions,
  baristaNext,
  editDb,
  fillName,
  item,
  noSideways,
  openMenu,
  payTng,
  quickAdd,
  readDb,
  resume,
  toCart
} from './helpers.ts';

test('C1 one drink with default options: menu → name → TNG → Received → Preparing → Ready → Collected', async ({
  page
}) => {
  await openMenu(page);
  await noSideways(page);
  // Latte needs options: the options page opens with the defaults already chosen.
  await item(page, 'latte').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  await expect(sheet.getByRole('radio', { name: /^Hot/ })).toBeChecked();
  await expect(sheet.getByRole('radio', { name: /^Regular/ })).toBeChecked();
  await expect(sheet.getByTestId('item-add')).toHaveText(/^Add( to order)?\s·\sRM\s12\.00$/);
  await sheet.getByTestId('item-add').click();
  await expect(sheet).toBeHidden();
  await expect(page.getByTestId('cart-bar')).toContainText('RM 12.00');

  await toCart(page);
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  // Defaults are summarised briefly: "Hot" (regular size and full sugar go unsaid).
  await expect(page.getByTestId('cart-line')).toContainText('Hot');
  await expect(page.getByTestId('cart-line')).not.toContainText('Large');
  await expect(page.getByTestId('cart-total')).toHaveText('RM 12.00');
  await fillName(page, 'Aiman');
  await expect(page.getByTestId('pay')).toHaveText('Pay RM 12.00 · Touch ’n Go');
  await noSideways(page);

  const no = await payTng(page);
  expect(no).toBe('A013');
  await expect(page.getByTestId('status-line')).toContainText('Received');
  await expect(page.getByTestId('order-total')).toHaveText('RM 12.00');
  await baristaNext(page, 'Preparing');
  await baristaNext(page, 'Ready');
  await expect(page.getByTestId('ready-banner')).toBeVisible();
  await expect(page.getByTestId('do-now')).toHaveText('Go to the truck and show A013.');
  await baristaNext(page, 'Collected');
  await expect(page.getByTestId('do-now')).toHaveText('All done — enjoy, Aiman.');
  await noSideways(page);

  // Exactly one order for Aiman, paid and collected, priced by the "server".
  const mine = (await readDb(page)).orders.filter((o) => o.pickup_name === 'Aiman');
  expect(mine).toHaveLength(1);
  expect(mine[0]).toMatchObject({ status: 'collected', order_no: 'A013', total_sen: 1200 });
});

test('C3 mixed order: 2 drinks with different options + 2 pastries, edit a line, remove a line, totals match the server', async ({
  page
}) => {
  await openMenu(page);
  // Latte iced + large = 12 + 1 + 2 = RM 15
  await addWithOptions(page, 'latte', async (s) => {
    await s.getByRole('radio', { name: /^Iced/ }).check();
    await s.getByRole('radio', { name: /^Large/ }).check();
  });
  // Matcha hot regular + oat milk = 14 + 2 = RM 16
  await addWithOptions(page, 'matcha', async (s) => {
    await s.getByRole('checkbox', { name: /^Oat milk/ }).check();
  });
  await quickAdd(page, 'croissant', 'Butter Croissant'); // RM 8
  await quickAdd(page, 'banana', 'Banana Bread'); // RM 7
  await expect(page.getByTestId('cart-bar-total')).toHaveText('RM 46.00');

  await toCart(page);
  const lines = page.getByTestId('cart-line');
  await expect(lines).toHaveCount(4);
  await expect(lines.nth(0)).toContainText('Iced · Large');
  await expect(lines.nth(1)).toContainText('+ Oat milk');
  await expect(page.getByTestId('cart-total')).toHaveText('RM 46.00');

  // Edit the latte: back to hot, regular, and make it 2 → 2 × 12 = 24
  await lines.nth(0).getByTestId('line-edit').click();
  const sheet = page.getByTestId('item-sheet');
  await expect(sheet.getByRole('radio', { name: /^Iced/ })).toBeChecked();
  await sheet.getByRole('radio', { name: /^Hot/ }).check();
  await sheet.getByRole('radio', { name: /^Regular/ }).check();
  await sheet.getByTestId('item-qty-more').click();
  await sheet.getByTestId('item-add').click();
  await expect(sheet).toBeHidden();
  await expect(lines.nth(0)).toContainText('Hot');
  await expect(lines.nth(0)).not.toContainText(/Iced|Large/);
  await expect(lines.nth(0).getByTestId('line-qty').locator('output')).toHaveText('2');
  await expect(page.getByTestId('cart-total')).toHaveText('RM 55.00'); // 24 + 16 + 8 + 7

  // Remove the banana bread → 48
  await page.getByRole('button', { name: 'Remove Banana Bread' }).first().click();
  await expect(lines).toHaveCount(3);
  await expect(page.getByTestId('cart-total')).toHaveText('RM 48.00');

  await fillName(page, 'Mixed');
  await expect(page.getByTestId('pay')).toContainText('RM 48.00');
  await payTng(page);
  await expect(page.getByTestId('order-total')).toHaveText('RM 48.00');

  // The "server" priced it from the menu: same total, same lines.
  const o = (await readDb(page)).orders.find((x) => x.pickup_name === 'Mixed')!;
  expect(o.total_sen).toBe(4800);
  expect(o.items.map((l) => [l.item_id, l.qty, l.line_total_sen])).toEqual([
    ['latte', 2, 2400],
    ['matcha', 1, 1600],
    ['croissant', 1, 800]
  ]);
});

test('C4 search → add from results; no results → clear search', async ({ page }) => {
  await openMenu(page);
  const search = page.getByTestId('menu-search');

  await search.fill('croiss');
  await expect(page.getByTestId('result-count')).toHaveText('2 results for “croiss”');
  await expect(item(page, 'croissant')).toBeVisible();
  await expect(item(page, 'latte')).toHaveCount(0);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await expect(item(page, 'croissant').getByTestId('in-cart')).toHaveText('1');
  // The sold-out match is shown but cannot be added from the results either.
  await expect(item(page, 'almond').getByTestId('quick-add')).toBeDisabled();

  await search.fill('qqqzzz');
  await expect(page.getByTestId('no-results')).toContainText('Nothing matches “qqqzzz”');
  await expect(page.getByTestId('menu-item')).toHaveCount(0);
  await page.getByTestId('no-results').getByRole('button', { name: 'Clear search' }).click();
  await expect(search).toHaveValue('');
  await expect(page.getByTestId('no-results')).toHaveCount(0);
  await expect(item(page, 'latte')).toBeVisible();
  // The item added from the search results is still in the order.
  await expect(page.getByTestId('cart-bar')).toContainText('RM 8.00');
  await noSideways(page);
});

test('C5 item sells out while it sits in the cart → flagged, Pay blocked until removed', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await quickAdd(page, 'banana', 'Banana Bread');
  await toCart(page);
  await fillName(page, 'Sold');
  await expect(page.getByTestId('pay')).toBeEnabled();

  // The owner marks croissants sold out; the phone comes back into view (no reload).
  await editDb(page, "db.items.find((i) => i.id === 'croissant').sold_out = true;");
  await resume(page);
  const flagged = page.locator('[data-testid="cart-line"][data-issue="sold_out"]');
  await expect(flagged).toHaveCount(1);
  await expect(flagged).toContainText('Butter Croissant');
  await expect(flagged.getByTestId('line-issue')).toBeVisible();
  await expect(page.getByTestId('cart-issues')).toBeVisible();
  await expect(page.getByTestId('pay')).toBeDisabled();

  await flagged.getByTestId('line-remove').click();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  await expect(page.getByTestId('cart-issues')).toHaveCount(0);
  await expect(page.getByTestId('pay')).toBeEnabled();
  await payTng(page);
  const o = (await readDb(page)).orders.find((x) => x.pickup_name === 'Sold')!;
  expect(o.items.map((l) => l.item_id)).toEqual(['banana']);
});

test('C5 sold out between the last menu refresh and Pay → server refuses, line can be removed', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await quickAdd(page, 'banana', 'Banana Bread');
  await toCart(page);
  await fillName(page, 'Late');
  await editDb(page, "db.items.find((i) => i.id === 'croissant').sold_out = true;");
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toContainText(
    'Butter Croissant has just sold out. Remove it to continue.'
  );
  await expect(page.getByTestId('pay')).toBeDisabled();
  await page.getByTestId('error-remove').click();
  await expect(page.getByTestId('pay')).toBeEnabled();
  expect((await readDb(page)).orders.filter((o) => o.pickup_name === 'Late')).toHaveLength(0);
});

test('C6 ordering paused while browsing → banner, Pay blocked; resumed → Pay works without reload', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');

  // Paused while the customer is on the menu.
  await editDb(page, 'db.settings.onlinePaused = true;');
  await resume(page);
  await expect(page.getByTestId('paused-banner')).toContainText('Online ordering is paused');
  await expect(page.getByTestId('open-pill')).toHaveText('Paused');
  await expect(item(page, 'latte')).toBeVisible(); // still browsable

  await toCart(page);
  await expect(page.getByTestId('paused-banner')).toBeVisible();
  await expect(page.getByTestId('pay')).toBeDisabled();
  // QC3-5: nothing to fill in while paused
  await expect(page.getByTestId('pickup-name')).toHaveCount(0);

  // Resumed: the cart page picks it up when the phone comes back into view.
  await editDb(page, 'db.settings.onlinePaused = false;');
  await resume(page);
  await expect(page.getByTestId('paused-banner')).toHaveCount(0);
  await expect(page.getByTestId('pay')).toBeEnabled();
  await fillName(page, 'Pause');
  await payTng(page);
  expect((await readDb(page)).orders.filter((o) => o.pickup_name === 'Pause')).toHaveLength(1);
});

test('C6 paused after the cart loaded → Pay is refused with the paused message, no order', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Race');
  await editDb(page, 'db.settings.onlinePaused = true;');
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toContainText('Online ordering is paused');
  await expect(page.getByTestId('paused-banner')).toBeVisible();
  await expect(page.getByTestId('pay')).toBeDisabled();
  expect((await readDb(page)).orders.filter((o) => o.pickup_name === 'Race')).toHaveLength(0);
});
