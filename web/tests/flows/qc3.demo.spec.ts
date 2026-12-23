/**
 * Inspector review qc3, customer side (DEMO build):
 * #1 Back from the status page / empty cart lead to the order · #2 slim pinned "Pay ↓" bar
 * when the pay panel scrolls (150 %) · #3 iPhone Text Size (Dynamic Type) · #4 item sheet
 * footer at 200 % · #5 paused cart asks for nothing · #7 status announced once ·
 * #8 neutral Ready wording, a real pause icon.
 * "Zoom" is emulated like Safari's page zoom: a smaller CSS viewport at a higher DPR.
 */
import { expect, test, type Page } from '@playwright/test';
import {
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

const zoom = (z: number) => ({
  viewport: { width: Math.round(375 / z), height: Math.round(667 / z) },
  deviceScaleFactor: 2 * z
});

/** The element's text is shown whole (no ellipsis / clipping). */
const notCut = (loc: ReturnType<Page['getByTestId']>) =>
  loc.evaluate((el) => el.scrollWidth <= el.clientWidth + 1);

/** Is the centre of `testid` the topmost element there (nothing pinned over it)? */
const onTop = (page: Page, testid: string) =>
  page.getByTestId(testid).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && (hit === el || el.contains(hit));
  });

test('QC3-1 after paying, Back goes to the menu with the order pill; the empty cart links to the order', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Mei');
  const no = await payTng(page);
  const token = tokenOf(page);

  // Back from the status page: the menu, which shows the order in progress
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  const pill = page.getByTestId('order-pill');
  await expect(pill).toBeVisible();
  await expect(pill).toContainText(`#${no}`);

  // an empty cart (e.g. the cart tab reopened) points to the order as well
  await page.goto('/cart');
  await expect(page.getByTestId('cart-empty')).toBeVisible();
  const cartPill = page.getByTestId('order-pill');
  await expect(cartPill).toBeVisible();
  await expect(cartPill).toContainText(`Your order #${no}`);
  await cartPill.click();
  await expect(page).toHaveURL(new RegExp(`/order/${token}$`));
  await expect(page.getByTestId('order-no')).toHaveText(no);
});

test('QC3-1b the empty cart shows no order pill when there is no order in progress', async ({
  page
}) => {
  await openMenu(page);
  await page.goto('/cart');
  await expect(page.getByTestId('cart-empty')).toBeVisible();
  await expect(page.getByTestId('order-pill')).toHaveCount(0);
});

test.describe('200 % zoom on a 360×640 phone', () => {
  // QC6: the slim bar is needed only where total + Pay alone exceed 40 % of the screen
  test.use({ viewport: { width: 180, height: 320 }, deviceScaleFactor: 4 });

  test('QC3-2 the pay panel scrolls with the page, a one-line "Pay RM x ↓" bar stays pinned', async ({
    page
  }) => {
    await openMenu(page);
    await quickAdd(page, 'croissant', 'Butter Croissant');
    await toCart(page);
    await expect(page.getByTestId('bottom-bar')).toHaveCSS('position', 'static');
    const slim = page.getByTestId('pay-slim');
    await expect(slim).toBeVisible();
    await expect(slim).toHaveCSS('position', 'fixed');
    await expect(slim).toHaveText(/^Pay RM 8\.00\s*↓$/);
    const vh = page.viewportSize()!.height;
    const sb = (await slim.boundingBox())!;
    expect(sb.height / vh, 'slim bar ≤ 18 % of the screen').toBeLessThanOrEqual(0.18);
    expect(sb.y + sb.height).toBeLessThanOrEqual(vh + 1); // pinned to the bottom
    // one line: the label wraps into no second line box
    const lines = await slim
      .getByTestId('pay-slim-label')
      .evaluate((el) => el.getClientRects().length);
    expect(lines).toBe(1);
    expect(await notCut(slim.getByTestId('pay-slim-label')), 'label not cut off').toBe(true);
    // nothing pinned over the name field once it is scrolled to
    await page.getByTestId('pickup-name').scrollIntoViewIfNeeded();
    expect(await onTop(page, 'pickup-name')).toBe(true);

    // no name yet: the slim bar takes you to the full pay panel (no order is made)
    await page.evaluate(() => window.scrollTo(0, 0));
    await slim.getByTestId('pay-slim-go').click();
    await expect(page.getByTestId('pay')).toBeInViewport();
    await expect(page).toHaveURL(/\/cart$/);
    expect((await readDb(page)).orders.filter((o) => o.status === 'awaiting_payment')).toHaveLength(
      0
    );
    // at the full panel the slim bar steps aside: the real Pay button is not covered
    await expect(slim).toBeHidden();
    expect(await onTop(page, 'pay')).toBe(true);

    // everything valid: the slim bar pays directly
    await fillName(page, 'Mei');
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(slim).toBeVisible();
    await slim.getByTestId('pay-slim-go').click();
    await expect(page).toHaveURL(/\/pay\/mock\/mock_[0-9a-f]{32}/);
  });
});

test('QC3-2b no slim pay bar while the full pay panel is pinned (100 %)', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await expect(page.getByTestId('bottom-bar')).toHaveCSS('position', 'fixed');
  await expect(page.getByTestId('pay-slim')).toHaveCount(0);
});

test('QC3-3 text follows iPhone Text Size (-apple-system-body); default look unchanged; 20 px root fits', async ({
  page
}) => {
  await openMenu(page);
  // the rule is in the shipped CSS (Chromium does not support the keyword, so it is inert here)
  const css = await page.evaluate(async () => {
    const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')];
    const texts = await Promise.all(links.map((l) => fetch(l.href).then((r) => r.text())));
    return (
      texts.join('\n') +
      [...document.querySelectorAll('style')].map((s) => s.textContent).join('\n')
    );
  });
  expect(css).toMatch(
    /@supports\s*\(\s*font:\s*-apple-system-body\s*\)\s*\{\s*html\s*\{\s*font:\s*-apple-system-body\s*;?\s*font-family:/
  );
  // default look in Chromium: 16 px root, Noto Sans body
  const look = await page.evaluate(() => ({
    root: getComputedStyle(document.documentElement).fontSize,
    body: getComputedStyle(document.body).fontSize,
    family: getComputedStyle(document.body).fontFamily
  }));
  expect(look.root).toBe('16px');
  expect(look.body).toBe('16px');
  expect(look.family).toMatch(/^"?Noto Sans"?/);

  // a 20 px root (larger Text Size): menu, sheet and cart still fit the width
  const big = () => page.addStyleTag({ content: 'html { font-size: 20px !important; }' });
  await big();
  await noSideways(page);
  await item(page, 'latte').locator('.item__main').click();
  await expect(page.getByTestId('item-sheet')).toBeVisible();
  await noSideways(page);
  await page.getByTestId('item-sheet').getByTestId('item-add').click();
  await toCart(page);
  await big();
  await noSideways(page);
  await expect(page.getByTestId('pay')).toBeVisible();
});

test.describe('200% zoom on a 375×667 phone', () => {
  test.use(zoom(2));

  test('QC3-4 item sheet: the full footer scrolls with the options, a slim Add bar stays pinned', async ({
    page
  }) => {
    await openMenu(page);
    await item(page, 'latte').locator('.item__main').click();
    const sheet = page.getByTestId('item-sheet');
    await expect(sheet).toBeVisible();
    const vh = page.viewportSize()!.height;
    const pinned = sheet.getByTestId('sheet-pinned');
    await expect(pinned).toBeVisible();
    const pb = (await pinned.boundingBox())!;
    expect(pb.height / vh, 'pinned bar ≤ 20 % of the screen').toBeLessThanOrEqual(0.2);
    // required choices out of sight: "Choose options" first, then the Add bar
    await pinned.getByTestId('item-choose-cue').click();
    const slim = pinned.getByTestId('item-add-slim');
    await expect(slim).toHaveText(/^Add · RM 12\.00$/);
    expect(await notCut(slim.getByTestId('item-add-slim-label')), 'price not cut off').toBe(true);
    // the stepper and full Add button are in the scrolling page, not pinned
    await expect(pinned.getByTestId('item-qty')).toHaveCount(0);
    const qty = sheet.getByTestId('item-qty');
    await qty.scrollIntoViewIfNeeded();
    await expect(qty).toBeInViewport();
    await sheet.getByTestId('item-qty-more').click();
    await expect(slim).toHaveText(/^Add · RM 24\.00$/);
    await page.waitForTimeout(600); // a separate tap
    await slim.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByTestId('cart-bar')).toContainText('(2)');
    await noSideways(page);
  });
});

test.describe('150% zoom (sheet)', () => {
  test.use(zoom(1.5));

  test('QC3-4b item sheet at 150%: the whole footer still fits pinned (≤ 40 %)', async ({
    page
  }) => {
    await openMenu(page);
    await item(page, 'latte').locator('.item__main').click();
    const sheet = page.getByTestId('item-sheet');
    const pinned = sheet.getByTestId('sheet-pinned');
    await expect(pinned.getByTestId('item-add')).toBeVisible();
    await expect(pinned.getByTestId('item-qty')).toBeVisible();
    await expect(sheet.getByTestId('item-add-slim')).toHaveCount(0);
    const pb = (await pinned.boundingBox())!;
    expect(pb.height / page.viewportSize()!.height).toBeLessThanOrEqual(0.4);
  });
});

test('QC3-4c item sheet on a normal phone: stepper and Add share one row', async ({ page }) => {
  await openMenu(page);
  await item(page, 'latte').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  const q = (await sheet.getByTestId('item-qty').boundingBox())!;
  const a = (await sheet.getByTestId('item-add').boundingBox())!;
  expect(Math.abs(q.y + q.height / 2 - (a.y + a.height / 2))).toBeLessThan(4);
  await expect(sheet.getByTestId('item-add-slim')).toHaveCount(0);
});

test('QC3-5 paused: the cart asks for no name or payment method, and says why', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await editDb(page, 'db.settings.onlinePaused = true;');
  await page.goto('/cart');
  await expect(page.getByTestId('cart-line')).toHaveCount(1);
  const banner = page.getByTestId('paused-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Your order is saved on this phone');
  await expect(page.getByTestId('pickup-name')).toHaveCount(0);
  await expect(page.getByTestId('pay-method')).toHaveCount(0);
  await expect(page.getByTestId('pay')).toBeDisabled();

  // back on: name and payment are asked for again
  await editDb(page, 'db.settings.onlinePaused = false;');
  await page.reload();
  await expect(page.getByTestId('pickup-name')).toBeVisible();
  await expect(page.getByTestId('pay-method')).toBeVisible();
});

test('QC3-7 each status is announced once, in one live region', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Mei');
  await payTng(page);
  const line = page.getByTestId('status-line');
  const once = async (word: RegExp) => {
    const text = (await line.textContent())!;
    expect(text.match(word)?.length ?? 0, `"${text}"`).toBe(1);
    // the page-wide live region does not say it a second time
    await expect(page.getByTestId('live')).not.toContainText(text.trim().slice(0, 12));
  };
  await baristaNext(page, 'Preparing');
  await once(/preparing/gi);
  await baristaNext(page, 'Ready');
  await once(/ready/gi);
  await baristaNext(page, 'Collected');
  await once(/collected/gi);
});

test('QC3-8 Ready wording fits iced drinks; the paused banner shows a pause icon', async ({
  page
}) => {
  await openMenu(page);
  await item(page, 'kopipeng').locator('.item__main').click();
  await page.getByTestId('item-sheet').getByTestId('item-add').click();
  await toCart(page);
  await fillName(page, 'Mei');
  await payTng(page);
  await baristaNext(page, 'Preparing');
  await baristaNext(page, 'Ready');
  const ready = page.getByTestId('ready-banner');
  await expect(ready).toContainText('Enjoy!');
  await expect(page.locator('main')).not.toContainText(/warm/i);

  await page.goto('/');
  await editDb(page, 'db.settings.onlinePaused = true;');
  await page.reload();
  await expect(page.getByTestId('paused-banner').locator('[data-icon]')).toHaveAttribute(
    'data-icon',
    'pause'
  );
});
