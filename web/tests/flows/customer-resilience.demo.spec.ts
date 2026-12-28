/**
 * Customer flows C9–C13 (test plan section 2) on the DEMO build: refresh / reopen,
 * two orders in a row, owner cancels, Back on every screen, names and notes.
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
  toCart,
  tokenOf
} from './helpers.ts';

test('C9 refresh on every screen keeps the cart, the payment page and the order status', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await addWithOptions(page, 'latte', (s) => s.getByRole('radio', { name: /^Iced/ }).check());

  // menu
  await page.reload();
  await expect(page.getByTestId('cart-bar')).toContainText('View order (2) · RM 21.00');
  // menu with the options page open
  await item(page, 'banana').locator('.item__main').click();
  await expect(page.getByTestId('item-sheet')).toBeVisible();
  await page.reload();
  await expect(item(page, 'latte')).toBeVisible();
  await expect(page.getByTestId('cart-bar')).toContainText('RM 21.00');

  // cart
  await toCart(page);
  await fillName(page, 'Refresh');
  await page.getByTestId('order-note').fill('Pack together');
  await page.reload();
  await expect(page.getByTestId('cart-line')).toHaveCount(2);
  await expect(page.getByTestId('pickup-name')).toHaveValue('Refresh');
  await expect(page.getByTestId('order-note')).toHaveValue('Pack together');
  await expect(page.getByTestId('cart-total')).toHaveText('RM 21.00');

  // payment page
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  await page.reload();
  await expect(page.getByTestId('mock-amount')).toHaveText('RM 21.00');
  await page.getByTestId('mock-pay').click();

  // status page
  await expect(page.getByTestId('order-no')).toHaveText('A013');
  await baristaNext(page, 'Preparing');
  await page.reload();
  await expect(page.getByTestId('order-no')).toHaveText('A013');
  await expect(page.getByTestId('status-line')).toContainText('Preparing');
  expect((await readDb(page)).orders.filter((o) => o.pickup_name === 'Refresh')).toHaveLength(1);
});

test('C9 reopening the browser restores the cart and the order', async ({ page, browser }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Reopen');
  const no = await payTng(page);
  const statusUrl = page.url();
  // a second, unpaid cart in progress
  await page.getByTestId('order-more').click();
  await quickAdd(page, 'banana', 'Banana Bread');

  // "Kill" the browser: a brand-new browser with only what the phone had saved.
  const saved = await page.context().storageState();
  await page.context().close();
  const ctx = await browser.newContext({ ...test.info().project.use, storageState: saved });
  const again = await ctx.newPage();
  await again.goto('/');
  await expect(again.getByTestId('order-pill')).toContainText(`#${no}`);
  await expect(again.getByTestId('cart-bar')).toContainText('View order (1) · RM 7.00');
  await again.goto(statusUrl);
  await expect(again.getByTestId('order-no')).toHaveText(no);
  await expect(again.getByTestId('status-line')).toContainText('Received');
  await ctx.close();
});

test('C10 two orders in a row from one phone → both tracked, each with its own menu pill', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Twice');
  const first = await payTng(page);
  const firstUrl = page.url();

  await page.getByTestId('order-more').click();
  await expect(page.getByTestId('order-pill')).toContainText(`#${first}`);
  await quickAdd(page, 'banana', 'Banana Bread');
  await toCart(page);
  // the name is remembered for the next order
  await expect(page.getByTestId('pickup-name')).toHaveValue('Twice');
  const second = await payTng(page);
  expect([first, second]).toEqual(['A013', 'A014']);
  const secondUrl = page.url();
  expect(tokenOf(page)).not.toBe(/\/order\/([0-9a-f]{48})/.exec(firstUrl)![1]);

  await page.getByTestId('order-more').click();
  await expect(page.getByTestId('order-pill')).toContainText(['#A014', '#A013']); // both, newest first

  // both status pages still work and track their own order
  await page.goto(firstUrl);
  await expect(page.getByTestId('order-no')).toHaveText('A013');
  await baristaNext(page, 'Preparing');
  await page.goto(secondUrl);
  await expect(page.getByTestId('order-no')).toHaveText('A014');
  await expect(page.getByTestId('status-line')).toContainText('Received');

  // once the latest is collected, only the one still in progress is left
  await baristaNext(page, 'Preparing');
  await baristaNext(page, 'Ready');
  await baristaNext(page, 'Collected');
  await page.getByTestId('order-more').click();
  await expect(page.getByTestId('order-pill')).toContainText('#A013');
  await expect(page.getByTestId('order-pill')).toContainText('Preparing');
});

test('C11 owner cancels a paid order → customer sees Cancelled with the refund note', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Nadia');
  const no = await payTng(page);
  await baristaNext(page, 'Preparing');

  // What cancel_order does: status → cancelled (refund is handled at the truck).
  await editDb(page, `db.orders.find((o) => o.order_no === '${no}').status = 'cancelled';`);
  // The page polls every 5 s; allow two polls.
  await expect(page.getByTestId('status-line')).toContainText('Cancelled', { timeout: 12_000 });
  await expect(page.getByRole('heading', { name: 'Order cancelled' })).toBeVisible();
  await expect(page.getByText(`Order ${no} · Cancelled`)).toBeVisible();
  await expect(page.getByText('Sorry, Nadia, we couldn’t make this one.')).toBeVisible();
  await expect(page.getByTestId('do-now')).toHaveText(
    'Show this screen at the window for your refund.'
  );
  await expect(page.getByTestId('ready-banner')).toHaveCount(0);
  await expect(page.getByTestId('order-more')).toHaveText('Back to menu');
  await noSideways(page);

  // Terminal: the menu no longer advertises it as an order in progress.
  await page.getByTestId('order-more').click();
  await expect(page.getByTestId('order-pill')).toHaveCount(0);
});

test('C12 Back on every screen: no dead ends, no lost cart, never back into payment', async ({
  page
}) => {
  await openMenu(page);

  // Options page opened straight after the QR scan: Back closes it, stays on the menu.
  await item(page, 'latte').locator('.item__main').click();
  await expect(page.getByTestId('item-sheet')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('item-sheet')).toBeHidden();
  await expect(page).toHaveURL(/\/$/);
  await expect(item(page, 'latte')).toBeVisible();

  // ...and closing it with × does not leave an extra Back step behind.
  await item(page, 'latte').locator('.item__main').click();
  await page.getByTestId('item-sheet').getByRole('button', { name: 'Close' }).click();
  await expect(page.getByTestId('item-sheet')).toBeHidden();
  await addWithOptions(page, 'latte');
  await quickAdd(page, 'croissant', 'Butter Croissant');

  // menu ↔ cart
  await toCart(page);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId('cart-bar')).toContainText('View order (2) · RM 20.00');
  await page.goForward();
  await expect(page.getByTestId('cart-line')).toHaveCount(2);

  // the edit page on the cart: Back closes it, the cart stays
  await page.getByTestId('cart-line').first().getByTestId('line-edit').click();
  await expect(page.getByTestId('item-sheet')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('item-sheet')).toBeHidden();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('cart-line')).toHaveCount(2);

  // cart → payment → Back: the cart is intact, paying again reuses the same order
  await fillName(page, 'Backer');
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  const payUrl = page.url();
  await page.goBack();
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('cart-line')).toHaveCount(2);
  await expect(page.getByTestId('pay')).toBeEnabled();
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(payUrl);
  await page.getByTestId('mock-pay').click();
  await expect(page.getByTestId('order-no')).toHaveText('A013');

  expect((await readDb(page)).orders.filter((o) => o.pickup_name === 'Backer')).toHaveLength(1);

  // status → Back, all the way to where the visit started: never the payment page,
  // every step is an app page with a way on (the menu was the first page).
  const visited: string[] = [];
  for (let i = 0; i < 10; i++) {
    await page.goBack();
    await page.waitForLoadState();
    if (!page.url().startsWith('http')) break; // left the site: past the QR landing page
    const path = new URL(page.url()).pathname;
    visited.push(path);
    expect(path).not.toMatch(/^\/pay\//);
    await expect(page.getByTestId('mock-pay')).toHaveCount(0);
    await expect(page.locator('main a, main button').first()).toBeVisible();
  }
  expect(visited.length).toBeGreaterThan(0);
  expect(visited.at(-1)).toBe('/');
});

test('C13 empty name is refused with a clear message, no order is sent', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  for (const name of ['', '    ']) {
    await fillName(page, name);
    await page.getByTestId('pay').click();
    await expect(page.getByTestId('name-error')).toBeVisible();
    await expect(page.getByTestId('pickup-name')).toBeFocused();
    await expect(page).toHaveURL(/\/cart$/);
  }
  expect((await readDb(page)).orders.filter((o) => o.status === 'awaiting_payment')).toHaveLength(
    0
  );
});

test('C13 a 31-character name is cut to 30 and accepted; 30 is the limit', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  const name31 = 'Abcdefghij Klmnopqrst Uvwxyzabc'; // 31
  expect(name31).toHaveLength(31);
  await page.getByTestId('pickup-name').pressSequentially(name31);
  await expect(page.getByTestId('pickup-name')).toHaveValue(name31.slice(0, 30));
  await payTng(page);
  const o = (await readDb(page)).orders.find((x) => x.order_no === 'A013')!;
  expect(o.pickup_name).toBe(name31.slice(0, 30));
});

test('C13 emoji and Chinese characters in the name and notes survive to the status page', async ({
  page
}) => {
  const name = '陈小明 ☕️😀';
  const itemNote = '少冰 🧊 please';
  const orderNote = '谢谢! 🙏 Terima kasih';
  await openMenu(page);
  await addWithOptions(page, 'latte', (s) => s.getByTestId('item-note').fill(itemNote));
  await toCart(page);
  await expect(page.getByTestId('cart-line')).toContainText(itemNote);
  await fillName(page, name);
  await page.getByTestId('order-note').fill(orderNote);
  await payTng(page);
  await expect(page.getByText(`For ${name}`).or(page.getByText(name)).first()).toBeVisible();
  const o = (await readDb(page)).orders.find((x) => x.order_no === 'A013')!;
  expect(o.pickup_name).toBe(name);
  expect(o.note).toBe(orderNote);
  expect(o.items[0]!.note).toBe(itemNote);
  await noSideways(page);
});

test('C13 notes with emoji: the counter and the limit agree (80 characters, not 80 UTF-16 units)', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  const note = page.getByTestId('order-note');
  // 50 emoji = 50 characters (100 UTF-16 code units): well inside the 80-character limit.
  const fifty = '😀'.repeat(50);
  await note.fill('');
  await note.pressSequentially(fifty, { delay: 0 });
  await expect(note).toHaveValue(fifty);
  await expect(page.getByText('50/80')).toBeVisible();
  // the 81st character is refused, whatever it is
  await note.fill('');
  await note.pressSequentially('😀'.repeat(80) + 'x', { delay: 0 });
  await expect(note).toHaveValue('😀'.repeat(80));
  await expect(page.getByText('80/80')).toBeVisible();
  // the pickup name: 30 characters
  const name = page.getByTestId('pickup-name');
  await name.pressSequentially('😀'.repeat(31), { delay: 0 });
  await expect(name).toHaveValue('😀'.repeat(30));

  // the note on an item: 80 characters
  await page.getByTestId('cart-line').first().getByTestId('line-edit').click();
  const itemNote = page.getByTestId('item-sheet').getByTestId('item-note');
  await itemNote.pressSequentially('🧊'.repeat(81), { delay: 0 });
  await expect(itemNote).toHaveValue('🧊'.repeat(80));
  await page.getByTestId('item-sheet').getByTestId('item-add').click();

  // and the server accepts exactly what the phone allowed
  await payTng(page);
  const o = (await readDb(page)).orders.find((x) => x.order_no === 'A013')!;
  expect(o.pickup_name).toBe('😀'.repeat(30));
  expect(o.note).toBe('😀'.repeat(80));
  expect(o.items[0]!.note).toBe('🧊'.repeat(80));
});
