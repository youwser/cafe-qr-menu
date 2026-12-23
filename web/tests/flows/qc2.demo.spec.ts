/**
 * Inspector review qc2, customer side (DEMO build):
 * #1 cart on an iPhone SE · #2 150–200 % zoom · #8 browse-only while paused ·
 * #10 Removed · Undo · #11 one sugar vocabulary · #12 Add label, extras chips · #13 rem text.
 * "Zoom" is emulated like Safari's page zoom: a smaller CSS viewport at a higher DPR.
 */
import { expect, test, type Page } from '@playwright/test';
import {
  addWithOptions,
  editDb,
  fillName,
  item,
  noSideways,
  openMenu,
  payTng,
  quickAdd,
  toCart
} from './helpers.ts';

const SE = { viewport: { width: 375, height: 667 }, deviceScaleFactor: 2 };
const zoom = (z: number) => ({
  viewport: { width: Math.round(375 / z), height: Math.round(667 / z) },
  deviceScaleFactor: 2 * z
});

const box = async (page: Page, testid: string) =>
  (await page.getByTestId(testid).first().boundingBox())!;

test.describe('iPhone SE 375×667', () => {
  test.use(SE);

  test('QC2-1 cart: no toast follows from the menu; items first; Pay without a name shows the whole error', async ({
    page
  }) => {
    await openMenu(page);
    await quickAdd(page, 'croissant', 'Butter Croissant');
    await quickAdd(page, 'currypuff', 'Curry Puff');
    await page.getByTestId('cart-bar').click();
    await expect(page).toHaveURL(/\/cart$/);
    // the "Added …" toast stays on the menu
    await expect(page.getByTestId('toast')).toHaveCount(0);
    // QC6: the order comes first, the name field follows it
    const name = await box(page, 'pickup-name');
    expect(name.y).toBeGreaterThan((await box(page, 'cart-line')).y);

    // the page reserves exactly the pay bar's height (measured, not guessed)
    const bar = await box(page, 'bottom-bar');
    const pad = await page.evaluate(() =>
      parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom)
    );
    expect(pad).toBeGreaterThanOrEqual(bar.height);
    await expect(page.getByTestId('bottom-bar')).toHaveCSS('position', 'fixed');

    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.getByTestId('pay').click();
    const err = page.getByTestId('name-error');
    await expect(err).toBeVisible();
    await expect(err).toHaveText('Please enter a name so we can call you.');
    await expect(page.getByTestId('pickup-name')).toBeFocused();
    await page.waitForTimeout(400); // smooth scroll settles
    const e = (await err.boundingBox())!;
    const b = await box(page, 'bottom-bar');
    expect(e.y).toBeGreaterThanOrEqual(0);
    expect(e.y + e.height, 'error clear of the pay bar').toBeLessThanOrEqual(b.y);
    const input = await box(page, 'pickup-name');
    expect(input.y).toBeGreaterThanOrEqual(0);

    // a field below the items (the barista note) also scrolls clear of the pay bar
    await fillName(page, 'Mei');
    await page.getByTestId('order-note').focus();
    await page.waitForTimeout(300);
    const n = await box(page, 'order-note');
    expect(n.y + n.height).toBeLessThanOrEqual((await box(page, 'bottom-bar')).y);
  });

  test('QC2-10 minus at quantity 1 removes the line with "Removed · Undo"', async ({ page }) => {
    await openMenu(page);
    await addWithOptions(page, 'latte', async (s) => {
      await s.getByRole('radio', { name: /^Iced/ }).check();
    });
    await quickAdd(page, 'croissant', 'Butter Croissant');
    await toCart(page);
    const lines = page.getByTestId('cart-line');
    await expect(lines).toHaveCount(2);
    await lines.first().getByTestId('line-qty-less').click();
    await expect(lines).toHaveCount(1);
    const toast = page.getByTestId('toast');
    await expect(toast).toContainText('Removed Latte');
    const undo = toast.getByRole('button', { name: 'Undo' });
    const ub = (await undo.boundingBox())!;
    expect(Math.min(ub.width, ub.height)).toBeGreaterThanOrEqual(44);
    await page.waitForTimeout(700); // a separate tap, not a double tap
    await undo.click();
    await expect(lines).toHaveCount(2);
    await expect(lines.first()).toContainText('Latte');
    await expect(lines.first()).toContainText('Iced');
    await expect(page.getByTestId('cart-total')).toHaveText('RM 21.00');
    // the last line too: the cart empties, the toast (no pay bar now) still offers Undo
    await page.waitForTimeout(700);
    await lines.last().getByTestId('line-qty-less').click();
    await page.waitForTimeout(700);
    await lines.first().getByTestId('line-qty-less').click();
    await expect(page.getByTestId('cart-empty')).toBeVisible();
    await expect(toast).toContainText('Removed Latte');
    await page.waitForTimeout(700);
    await toast.getByRole('button', { name: 'Undo' }).click();
    await expect(lines).toHaveCount(1);
    await expect(lines.first()).toContainText('Latte');
  });

  test('QC2-12 Add label keeps "· RM 12.00" together; extras sit side by side', async ({
    page
  }) => {
    await openMenu(page);
    await item(page, 'latte').locator('.item__main').click();
    const sheet = page.getByTestId('item-sheet');
    const add = sheet.getByTestId('item-add');
    await expect(add).toHaveText(/^Add( to order)?\s·\sRM\s12\.00$/);
    const priceLines = await add
      .locator('[data-testid="item-add-price"]')
      .evaluate((el) => el.getClientRects().length);
    expect(priceLines, '"· RM 12.00" on one line').toBe(1);
    const chips = sheet.locator('.chip');
    expect(await chips.count()).toBe(4);
    const tops = await chips.evaluateAll((els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().top))
    );
    expect(new Set(tops).size, 'four extras in two rows').toBeLessThanOrEqual(2);
    for (const c of await chips.all()) {
      const b = (await c.boundingBox())!;
      expect(b.height).toBeGreaterThanOrEqual(44);
    }
    await noSideways(page);
  });
});

for (const z of [1.5, 2]) {
  test.describe(`${z * 100}% zoom on a 375×667 phone`, () => {
    test.use(zoom(z));

    test(`QC2-2 item sheet: quantity above a full-width Add; cart bar pins only when short (${z * 100}%)`, async ({
      page
    }) => {
      await openMenu(page);
      await item(page, 'latte').locator('.item__main').click();
      const sheet = page.getByTestId('item-sheet');
      const add = sheet.getByTestId('item-add');
      const qty = sheet.getByTestId('item-qty');
      const a = (await add.boundingBox())!;
      const q = (await qty.boundingBox())!;
      const vw = page.viewportSize()!.width;
      expect(q.y + q.height, 'stepper on its own row above the button').toBeLessThanOrEqual(a.y);
      expect(a.width, 'button spans the bar').toBeGreaterThanOrEqual(vw - 2 * 24 - 2);
      // the price moves out of the button, next to the quantity
      await expect(add).not.toContainText('RM');
      await expect(sheet.getByTestId('item-total')).toBeVisible();
      await expect(sheet.getByTestId('item-total')).toHaveText('RM 12.00');
      const tb = (await sheet.getByTestId('item-total').boundingBox())!;
      expect(tb.x + tb.width, 'price not cut off at the edge').toBeLessThanOrEqual(vw - 8);
      expect(q.x + q.width, 'stepper not cut off').toBeLessThanOrEqual(vw);
      await sheet.getByTestId('item-qty-more').click();
      await expect(sheet.getByTestId('item-total')).toHaveText('RM 24.00');
      await add.click();
      await expect(sheet).toBeHidden();

      await toCart(page);
      const bar = page.getByTestId('bottom-bar');
      // QC6: only total + Pay, short enough (≤ 40 % of the screen) to stay pinned
      await expect(bar).toHaveCSS('position', 'fixed');
      // a docked "Added" toast is not part of the bar: measure once it has gone
      await expect(bar.getByTestId('toast')).toHaveCount(0);
      const vh = page.viewportSize()!.height;
      await page
        .getByTestId('pickup-name')
        .evaluate((el) => el.scrollIntoView({ block: 'center' }));
      const nb = await box(page, 'pickup-name');
      const bb = (await bar.boundingBox())!;
      expect(bb.height).toBeLessThanOrEqual(vh * 0.4);
      // nothing is pinned over the name field
      expect(nb.y + nb.height).toBeLessThanOrEqual(bb.y);
      await fillName(page, 'Mei');
      await page.getByTestId('pay').scrollIntoViewIfNeeded();
      await expect(page.getByTestId('pay')).toBeInViewport();
      await expect(page.getByTestId('pay')).toBeEnabled();
      await noSideways(page);
    });
  });
}

test('QC2-8 paused: the menu is browse-only and the cart cannot be paid', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await editDb(page, 'db.settings.onlinePaused = true;');
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage)) if (k.includes('hint')) localStorage.removeItem(k);
  });
  await page.reload();
  const banner = page.getByTestId('paused-banner');
  await expect(banner).toContainText('Not taking online orders right now · order at the truck');
  await expect(page.getByTestId('hint-menu')).toHaveCount(0); // no "tap to choose" tip
  await expect(page.getByTestId('quick-add')).toHaveCount(0);
  await expect(page.getByTestId('in-cart')).toHaveCount(0);
  await expect(page.getByTestId('featured').getByRole('button')).toHaveCount(0);
  // the menu can still be read, options and prices included
  await item(page, 'latte').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('item-add')).toHaveCount(0);
  await expect(sheet.getByTestId('sheet-paused')).toContainText('Not taking online orders');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(sheet).toBeHidden();

  await page.getByTestId('cart-bar').click();
  await expect(page).toHaveURL(/\/cart$/);
  // QC3-5: nothing to fill in while paused (no name field, no payment method)
  await expect(page.getByTestId('pickup-name')).toHaveCount(0);
  await expect(page.getByTestId('pay-method')).toHaveCount(0);
  const pay = page.getByTestId('pay');
  await expect(pay).toBeDisabled();
  await expect(pay).toContainText('Not taking online orders');
});

test('QC2-11 one sugar vocabulary: sheet, cart and status say "Less sugar"', async ({ page }) => {
  await openMenu(page);
  await addWithOptions(page, 'latte', async (s) => {
    await expect(s.getByRole('radio', { name: 'Normal sugar' })).toBeChecked();
    await expect(s.getByRole('radio', { name: 'No sugar' })).toBeVisible();
    await s.getByRole('radio', { name: 'Less sugar' }).check();
  });
  await toCart(page);
  await expect(page.getByTestId('cart-line')).toContainText('Less sugar');
  await expect(page.getByTestId('cart-line')).not.toContainText('%');
  await fillName(page, 'Mei');
  await payTng(page);
  await expect(page.locator('main')).toContainText('Less sugar');
  await expect(page.locator('main')).not.toContainText('Sugar 50%');
});

test('QC2-13 text sizes follow the phone text-size setting (rem)', async ({ page }) => {
  await openMenu(page);
  const size = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((e) => parseFloat(getComputedStyle(e).fontSize));
  const before = { body: await size('body'), price: await size('[data-testid="item-price"]') };
  await page.evaluate(() => (document.documentElement.style.fontSize = '20px'));
  const after = { body: await size('body'), price: await size('[data-testid="item-price"]') };
  expect(after.body / before.body).toBeCloseTo(1.25, 2);
  expect(after.price / before.price).toBeCloseTo(1.25, 2);
});
