/**
 * C14 (large text, dark mode, reduced motion) and the browser side of the edge cases
 * E11–E13, E15, E16 on the DEMO build. The server side of the same cases is in
 * supabase/tests/customer-edge.test.ts.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  addWithOptions,
  editDb,
  fillName,
  item,
  noSideways,
  openMenu,
  payTng,
  quickAdd,
  readDb,
  toCart
} from './helpers.ts';

const CART_KEY = 'kopi-cart-v1';

/** Put a cart straight into storage (what the phone saved), then reload. */
async function seedCart(page: Page, lines: object[], extra: object = {}) {
  await page.evaluate(
    ([key, l, x]) =>
      localStorage.setItem(
        key,
        JSON.stringify({
          v: 1,
          lines: l,
          pickupName: 'Edge',
          note: '',
          method: 'tng',
          savedAt: Date.now(),
          ...x
        })
      ),
    [CART_KEY, lines, extra] as const
  );
  await page.reload();
}

/** Every element with own text on screen: text vs. its nearest opaque background ≥ 4.5:1. */
async function lowContrast(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const parse = (c: string) => c.match(/[\d.]+/g)!.map(Number);
    const lum = (rgb: number[]) => {
      const [r, g, b] = rgb.slice(0, 3).map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const bgOf = (el: Element | null): number[] => {
      for (let n = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c.length < 4 || c[3]! > 0.9) return c;
      }
      return parse(
        getComputedStyle(document.documentElement).backgroundColor || 'rgb(255,255,255)'
      );
    };
    const bad: string[] = [];
    for (const el of document.querySelectorAll('main *')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      const h = el as HTMLElement;
      if (!own || h.offsetParent === null || h.closest('[aria-hidden="true"], .sr-only')) continue;
      const cs = getComputedStyle(h);
      if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const fg = lum(parse(cs.color));
      const bg = lum(bgOf(h));
      const ratio = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
      const big =
        parseFloat(cs.fontSize) >= 24 ||
        (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
      if (ratio < (big ? 3 : 4.5))
        bad.push(`${h.textContent!.trim().slice(0, 30)} (${ratio.toFixed(2)})`);
    }
    return bad;
  });
}

/** Open a context like the current project's device, with overrides. */
async function phone(browser: Browser, over: Record<string, unknown>) {
  const use = test.info().project.use as Record<string, unknown>;
  const ctx = await browser.newContext({ ...use, ...over });
  return { ctx, page: await ctx.newPage() };
}

test('C14 large text (200 % zoom): no sideways scroll, the whole order can still be placed', async ({
  browser
}) => {
  const vp = test.info().project.use.viewport!;
  const { ctx, page } = await phone(browser, {
    // 200 % zoom = half the CSS viewport at twice the pixel density
    viewport: { width: Math.round(vp.width / 2), height: Math.round(vp.height / 2) },
    deviceScaleFactor: 2 * (test.info().project.use.deviceScaleFactor ?? 1)
  });
  await openMenu(page);
  await noSideways(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await expect(page.getByTestId('cart-bar')).toBeInViewport();
  await toCart(page);
  await noSideways(page);
  await fillName(page, 'Big');
  // At 200 % the pay bar is taller than 40 % of the screen, so it is not pinned (qc2 #2):
  // Pay is at the end of the page, one scroll away.
  await page.getByTestId('pay').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('pay')).toBeInViewport();
  await page.getByTestId('pay').click();
  // The demo's mock gateway page fits 200 % too now (Q11): a real tap on its Pay button.
  await expect(page).toHaveURL(/\/pay\/mock\//);
  await page.getByTestId('mock-pay').click();
  await expect(page).toHaveURL(/\/order\//);
  await expect(page.getByTestId('order-no')).toHaveText('A013');
  await noSideways(page);
  await expect(page.getByTestId('order-no')).toBeVisible();
  await ctx.close();
});

test('C14 dark mode on the phone: every screen stays readable (WCAG AA) and works', async ({
  browser
}) => {
  const { ctx, page } = await phone(browser, { colorScheme: 'dark' });
  await openMenu(page);
  expect(await lowContrast(page), 'menu').toEqual([]);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  expect(await lowContrast(page), 'cart').toEqual([]);
  await fillName(page, 'Dark');
  await payTng(page);
  expect(await lowContrast(page), 'status').toEqual([]);
  await ctx.close();
});

test('C14 reduced motion: no running animations on menu, item page, cart and status', async ({
  browser
}) => {
  const { ctx, page } = await phone(browser, { reducedMotion: 'reduce' });
  const running = () =>
    page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => a.playState === 'running')
        .filter((a) => {
          const t = a.effect?.getComputedTiming();
          // anything still moving after a short settle, or looping, counts
          return t?.iterations === Infinity || Number(t?.endTime ?? 0) > 50;
        })
        .map((a) => (a as CSSAnimation).animationName ?? a.constructor.name)
    );
  await openMenu(page);
  expect(await running(), 'menu').toEqual([]);
  await item(page, 'latte').locator('.item__main').click();
  await expect(page.getByTestId('item-sheet')).toBeVisible();
  expect(await running(), 'item page').toEqual([]);
  await page.getByTestId('item-sheet').getByTestId('item-add').click();
  await toCart(page);
  expect(await running(), 'cart').toEqual([]);
  await fillName(page, 'Still');
  await payTng(page);
  expect(await running(), 'status').toEqual([]);
  await ctx.close();
});

test('E11 order number A999 → the next order is A1000, shown in full on the phone', async ({
  page
}) => {
  await openMenu(page);
  await editDb(page, 'db.counters[db.seedDate] = 998;');
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Nine');
  expect(await payTng(page)).toBe('A999');
  await page.getByTestId('order-more').click();
  await quickAdd(page, 'banana', 'Banana Bread');
  await toCart(page);
  expect(await payTng(page)).toBe('A1000');
  await expect(page.getByTestId('order-no')).toHaveText('A1000');
  await expect(page).toHaveTitle(/#A1000/);
  await noSideways(page);
  // the number is not clipped
  const clipped = await page
    .getByTestId('order-no')
    .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  expect(clipped).toBe(false);
  await page.getByTestId('order-more').click();
  await expect(page.getByTestId('order-pill').first()).toContainText('#A1000');
  await noSideways(page);
});

test('E12 20 of one item is allowed, the 21st is refused with a clear message', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  const more = page.getByTestId('cart-line').getByTestId('line-qty-more');
  for (let i = 2; i <= 20; i++) await more.click();
  await expect(page.getByTestId('line-qty').locator('output')).toHaveText('20');
  await expect(page.getByTestId('cart-total')).toHaveText('RM 160.00');
  // the 21st: the + is off or the tap changes nothing, and the menu "+" says why
  if (await more.isEnabled()) await more.click();
  await expect(page.getByTestId('line-qty').locator('output')).toHaveText('20');
  await page.getByTestId('back').click();
  await item(page, 'croissant').getByTestId('quick-add').click();
  await expect(page.getByTestId('toast')).toHaveText(
    'An order can have at most 30 lines and 20 of each item.'
  );
  await toCart(page);
  await expect(page.getByTestId('line-qty').locator('output')).toHaveText('20');
  await fillName(page, 'Twenty');
  await payTng(page);
  const o = (await readDb(page)).orders.find((x) => x.pickup_name === 'Twenty')!;
  expect(o.items[0]!.qty).toBe(20);
});

test('E12 30 lines are allowed, a 31st line is refused with a clear message', async ({ page }) => {
  await openMenu(page);
  const thirty = Array.from({ length: 30 }, (_, i) => ({
    item_id: 'croissant',
    qty: 1,
    options: {},
    note: `n${i + 1}`
  }));
  await seedCart(page, thirty);
  await expect(page.getByTestId('cart-bar')).toContainText('View order (30)');
  await item(page, 'banana').getByTestId('quick-add').click();
  await expect(page.getByTestId('toast')).toHaveText(
    'An order can have at most 30 lines and 20 of each item.'
  );
  await toCart(page);
  await expect(page.getByTestId('cart-line')).toHaveCount(30);
  await payTng(page);
  const o = (await readDb(page)).orders.find((x) => x.pickup_name === 'Edge')!;
  expect(o.items).toHaveLength(30);
});

test('E12 an 80-character note is accepted; the 81st character is refused', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  const eighty = 'x'.repeat(80);
  await page.getByTestId('order-note').pressSequentially(eighty + 'y', { delay: 0 });
  await expect(page.getByTestId('order-note')).toHaveValue(eighty);
  await expect(page.getByText('80/80')).toBeVisible();
  await fillName(page, 'Note');
  await payTng(page);
  expect((await readDb(page)).orders.find((x) => x.pickup_name === 'Note')!.note).toBe(eighty);
});

test('E12 an over-limit saved cart is cleaned up on the phone and never sent as is', async ({
  page
}) => {
  await openMenu(page);
  // An old or edited saved cart: 31 lines, one of them qty 21, and a 31-character name.
  const lines = Array.from({ length: 31 }, (_, i) => ({
    item_id: 'croissant',
    qty: i === 0 ? 21 : 1,
    options: {},
    note: `n${i + 1}`
  }));
  await seedCart(page, lines, { pickupName: 'x'.repeat(31) });
  await toCart(page);
  // the qty-21 line is dropped and at most 30 lines are kept
  await expect(page.getByTestId('cart-line')).toHaveCount(30);
  for (const q of await page.getByTestId('line-qty').locator('output').all()) {
    await expect(q).toHaveText('1');
  }
  // the over-long name is not sent: the phone says what to fix
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('name-error')).toBeVisible();
  await expect(page.getByTestId('pickup-name')).toBeFocused();
  await expect(page).toHaveURL(/\/cart$/);
  expect((await readDb(page)).orders.filter((o) => o.status === 'awaiting_payment')).toHaveLength(
    0
  );
});

test('E13 empty menu: a clear message, no "Nothing matches" and no way to order', async ({
  page
}) => {
  await openMenu(page);
  await editDb(page, 'db.items.forEach((i) => (i.active = false));');
  await page.reload();
  await expect(page.getByTestId('menu-item')).toHaveCount(0);
  await expect(page.getByTestId('cart-bar')).toHaveCount(0);
  const main = page.locator('main');
  await expect(main).not.toContainText('Nothing matches');
  await expect(page.getByTestId('menu-empty')).toBeVisible();
  await expect(page.getByTestId('menu-empty')).toContainText('Please order at the truck');
  await noSideways(page);
});

test('E13 a whole category sold out: shown as sold out, nothing in it can be added', async ({
  page
}) => {
  await openMenu(page);
  await editDb(
    page,
    "db.items.filter((i) => i.category_id === 'pastry').forEach((i) => (i.sold_out = true));"
  );
  await page.reload();
  const pastry = page.locator('#sec-pastry');
  await expect(pastry).toBeVisible();
  const rows = pastry.getByTestId('menu-item');
  const n = await rows.count();
  expect(n).toBeGreaterThan(0);
  for (let i = 0; i < n; i++) {
    await expect(rows.nth(i)).toContainText('Sold out');
    const add = rows.nth(i).getByTestId('quick-add');
    if (await add.count()) await expect(add).toBeDisabled();
  }
  // the rest of the menu still works
  await addWithOptions(page, 'kopio');
  await expect(page.getByTestId('cart-bar')).toBeVisible();
});

test('E13 everything sold out: nothing can be added, the customer is told', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await editDb(page, 'db.items.forEach((i) => (i.sold_out = true));');
  await page.reload();
  await expect(item(page, 'latte')).toContainText('Sold out');
  for (const add of await page.getByTestId('quick-add').all()) await expect(add).toBeDisabled();
  // every row says so and cannot be opened
  const rows = page.getByTestId('menu-item');
  expect(await rows.count()).toBeGreaterThan(20);
  for (const row of await rows.all()) {
    await expect(row).toContainText('Sold out');
    await expect(row.locator('.item__main')).toBeDisabled();
  }
  await expect(page.getByTestId('featured')).toHaveCount(0);
  // the croissant already in the cart is flagged and Pay is off
  await toCart(page);
  await expect(page.getByTestId('cart-issues')).toBeVisible();
  await expect(page.getByTestId('pay')).toBeDisabled();
});

test('E15 a guessed or malformed status link finds nothing and offers a way back', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Secret');
  await payTng(page);
  const real = /\/order\/([0-9a-f]{48})/.exec(page.url())![1]!;
  const guesses = [
    'f'.repeat(48),
    real.slice(0, 47) + (real.endsWith('0') ? '1' : '0'), // one character off
    real.toUpperCase(),
    real.slice(0, 32),
    "' or 1=1 --",
    'A013'
  ];
  for (const g of guesses) {
    await page.goto(`/order/${encodeURIComponent(g)}`);
    await expect(page.getByTestId('order-not-found')).toHaveText(
      'We could not find this order. Check the link.'
    );
    await expect(page.locator('main')).not.toContainText('Secret');
    await expect(page.getByRole('link', { name: 'Back to menu' })).toBeVisible();
  }
});

test('E16 the 31st order in 10 minutes from one connection is refused with a clear message', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Spam');
  // 30 orders already placed from this connection in the last few minutes
  await editDb(page, 'db.rate = Array.from({ length: 30 }, (_, i) => Date.now() - i * 1000);');
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toContainText(
    'Too many orders from this connection. Please wait a few minutes, then try again.'
  );
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('cart-line')).toHaveCount(1); // cart kept
  expect((await readDb(page)).orders.filter((o) => o.pickup_name === 'Spam')).toHaveLength(0);
  // once the window has passed, the same phone can order again
  await editDb(page, 'db.rate = db.rate.map((t) => t - 11 * 60_000);');
  await payTng(page);
});
