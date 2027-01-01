/**
 * Dec 23 quality pass (DEMO build): text at 200 % (the brief-2 method: a 360×640 phone
 * halved to 180×320), offline during Pay and while idle on the cart, and the legal quick
 * wins a customer sees.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DB_KEY, editDb, fillName, item, openMenu, quickAdd, toCart } from './helpers.ts';

const ZOOMED = { width: 180, height: 320 };

type Box = { x: number; y: number; width: number; height: number };
const box = async (l: Locator): Promise<Box> => (await l.boundingBox())!;
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The ink of an element's text (a clipped or spilling word shows, unlike its box). */
const textBox = (l: Locator): Promise<Box> =>
  l.evaluate((el) => {
    const r = document.createRange();
    r.selectNodeContents(el);
    const { x, y, width, height } = r.getBoundingClientRect();
    return { x, y, width, height };
  });

async function croissantCart(page: Page, name = 'Aisyah') {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  if (name) await fillName(page, name);
}

// ---- 1: network lost on the Pay tap ----------------------------------------------------
test('D1 offline on the Pay tap: in-app error with Retry, nothing lost, no browser error page', async ({
  page
}) => {
  await croissantCart(page);
  await page.getByTestId('pay-duitnow').check({ force: true });
  await page.context().setOffline(true);
  await page.getByTestId('pay').click();
  const err = page.getByTestId('checkout-error');
  await expect(err).toContainText('No connection — you have not been charged. Try again.');
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('pickup-name')).toHaveValue('Aisyah');
  await expect(page.getByTestId('pay-duitnow')).toBeChecked();
  await expect(page.getByTestId('cart-line')).toHaveCount(1);

  await page.context().setOffline(false);
  await expect(err).toHaveCount(0); // QC6: the stale "No connection" goes by itself
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\/mock_/);
});

test('D1b "online" but the payment page cannot be reached: stays on the cart, one order after Retry', async ({
  page
}) => {
  await croissantCart(page, 'Zzqa');
  let down = true;
  await page.route('**/pay/mock/**', (r) =>
    down ? r.abort('internetdisconnected') : r.fallback()
  );
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toContainText('you have not been charged');
  await expect(page).toHaveURL(/\/cart$/);
  const made = () =>
    page.evaluate(
      () =>
        JSON.parse(localStorage.getItem('kopi-demo-db-v1')!).orders.filter(
          (o: { pickup_name: string }) => o.pickup_name === 'Zzqa'
        ).length
    );
  expect(await made()).toBe(1);
  down = false;
  await page.getByTestId('checkout-error').getByRole('button', { name: 'Retry' }).click();
  await expect(page).toHaveURL(/\/pay\/mock\/mock_/);
  expect(await made()).toBe(1); // the same request id: the same order
});

// ---- 4: offline while idle on the cart -------------------------------------------------
test('D4 the cart says it is offline within 15 s, and stops saying so when back', async ({
  page
}) => {
  await croissantCart(page);
  await expect(page.getByTestId('cart-offline')).toHaveCount(0);
  await page.context().setOffline(true);
  await expect(page.getByTestId('cart-offline')).toContainText('You’re offline', {
    timeout: 15_000
  });
  await page.context().setOffline(false);
  await expect(page.getByTestId('cart-offline')).toHaveCount(0, { timeout: 15_000 });
});

// ---- 2, 3, 5, 6: 200 % text ------------------------------------------------------------
test.describe('200 % text', () => {
  test.use({ viewport: ZOOMED });

  test('D2 status page: step labels do not overlap and the order number is whole', async ({
    page
  }) => {
    await openMenu(page);
    await quickAdd(page, 'croissant', 'Butter Croissant');
    await page.goto('/cart');
    await fillName(page, 'Aisyah');
    const pay = page.getByTestId('pay');
    if (await pay.isVisible()) await pay.click();
    else await page.getByTestId('pay-slim-go').click();
    await page.getByTestId('mock-pay').click();
    await expect(page.getByTestId('tracker')).toBeVisible();

    const labels = page.getByTestId('tracker').locator('li');
    const inks = [];
    for (let i = 0; i < 3; i++) inks.push(await textBox(labels.nth(i)));
    for (const [a, b] of [
      [0, 1],
      [1, 2],
      [0, 2]
    ])
      expect(overlaps(inks[a!]!, inks[b!]!), `labels ${a}/${b} overlap`).toBe(false);
    for (const b of inks) expect(b.x + b.width).toBeLessThanOrEqual(ZOOMED.width);

    const no = await textBox(page.getByTestId('order-no'));
    const col = await box(page.getByTestId('order-no'));
    expect(no.width, 'number wider than its column').toBeLessThanOrEqual(col.width + 0.5);
    expect(no.x).toBeGreaterThanOrEqual(0);
    expect(no.x + no.width).toBeLessThanOrEqual(ZOOMED.width);
  });

  test('D3 cart: nothing pinned covers the "Your order" heading when the page opens', async ({
    page
  }) => {
    await croissantCart(page, '');
    await page.goto('/cart');
    const h1 = page.getByRole('heading', { name: 'Your order' });
    const slim = page.getByTestId('pay-slim');
    await expect(slim).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    const h = await box(h1);
    const bar = await box(slim);
    expect(overlaps(h, bar), `heading ${h.y}–${h.y + h.height}, bar from ${bar.y}`).toBe(false);
    expect(h.y + h.height).toBeLessThanOrEqual(ZOOMED.height);
  });

  test('D5 item page: while the choices are out of sight the bar says "Choose options", not Add', async ({
    page
  }) => {
    await openMenu(page);
    await item(page, 'latte').locator('.item__main').click();
    const sheet = page.getByTestId('item-sheet');
    const cue = sheet.getByTestId('item-choose-cue');
    await expect(cue).toHaveText(/Choose options\s*↓/);
    await expect(sheet.getByTestId('item-add-slim')).toHaveCount(0);
    // the words and the arrow are all there (no ellipsis)
    expect(
      await cue
        .locator('span')
        .first()
        .evaluate((el) => el.scrollWidth <= el.clientWidth + 1)
    ).toBe(true);
    await cue.click();
    await expect(sheet.getByRole('radio', { name: /Hot/ })).toBeInViewport();
    await expect(sheet.getByTestId('item-add-slim')).toBeVisible();
    await expect(cue).toHaveCount(0);
  });

  test('D5b an item with no choices keeps its Add button at once', async ({ page }) => {
    await openMenu(page);
    await item(page, 'croissant').locator('.item__main').click();
    const sheet = page.getByTestId('item-sheet');
    await expect(sheet.getByTestId('item-add-slim')).toBeVisible();
    await expect(sheet.getByTestId('item-choose-cue')).toHaveCount(0);
  });

  test('D6 the search placeholder is not cut off', async ({ page }) => {
    await openMenu(page);
    const fit = await page.getByTestId('menu-search').evaluate((el: HTMLInputElement) => {
      const s = getComputedStyle(el);
      const c = document.createElement('canvas').getContext('2d')!;
      c.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      return {
        text: c.measureText(el.placeholder).width,
        room: el.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
      };
    });
    expect(fit.text).toBeLessThanOrEqual(fit.room);
  });
});

// ---- 7: staff tabs ----------------------------------------------------------------------
test.describe('staff board at 200 % on an iPad (landscape)', () => {
  test.use({ viewport: { width: 540, height: 405 } });

  test('D7 the overflowing tab strip shows there is more, until scrolled to the end', async ({
    page
  }) => {
    await page.goto('/staff');
    await page.getByLabel('Email').fill('owner@example.test');
    await page.getByLabel('Password', { exact: true }).fill('demo');
    await page.getByRole('button', { name: 'Sign in' }).click();
    const tabs = page.getByRole('tablist');
    await expect(tabs).toBeVisible();
    const later = page.getByRole('button', { name: 'Not now' });
    if (await later.isVisible()) await later.click();
    const more = page.getByTestId('tabs-more');
    await expect(more).toBeVisible();
    await tabs.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    await expect(more).toHaveCount(0);
    await tabs.scrollIntoViewIfNeeded(); // the demo bar takes most of this short window
    await expect(page.getByTestId('tab-done')).toBeInViewport({ ratio: 0.99 });
  });
});

// ---- legal quick wins -------------------------------------------------------------------
test('D8 the starred row is "Recommended" (not sales data)', async ({ page }) => {
  await openMenu(page);
  await expect(page.getByRole('heading', { name: 'Recommended' })).toBeVisible();
  await expect(page.getByText(/popular/i)).toHaveCount(0);
  await page.getByTestId('menu-search').fill('zzzz');
  await expect(page.getByTestId('no-results')).toContainText('Recommended');
  await expect(page.getByText(/popular/i)).toHaveCount(0);
});

const EXPIRED =
  'This order expired before payment was confirmed. If money was taken, it will still be honoured or refunded — show this screen at the truck.';

test('D9 expired and cancelled pages never claim nothing was charged', async ({ page }) => {
  await croissantCart(page);
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  // RT-04: the gateway's return link carries the return ref, not the token
  const ref = new URL(page.url()).searchParams.get('return')!.split('/').pop()!;
  const token = await page.evaluate(
    ([key, r]) =>
      (
        JSON.parse(localStorage.getItem(key)!) as {
          orders: { return_ref?: string; public_token: string }[];
        }
      ).orders.find((o) => o.return_ref === r)!.public_token,
    [DB_KEY, ref] as const
  );
  await editDb(
    page,
    `db.orders.find(o => o.public_token === '${token}').expires_at = '2000-01-01T00:00:00Z';`
  );
  await page.goto(`/order/${token}`);
  await expect(page.getByTestId('order-status')).toHaveAttribute('data-status', 'expired');
  await expect(page.getByText(EXPIRED)).toBeVisible();
  await expect(page.getByTestId('status-line')).toContainText('If money was taken');
  await expect(page.locator('main')).not.toContainText(/not been charged/);

  await editDb(page, `db.orders.find(o => o.public_token === '${token}').status = 'cancelled';`);
  await page.reload();
  await expect(page.getByTestId('order-status')).toHaveAttribute('data-status', 'cancelled');
  await expect(page.locator('main')).toContainText('Any money taken will be refunded.');
});

test('D10 the demo About sheet makes no halal or pork claim', async ({ page }) => {
  await openMenu(page);
  await page.getByTestId('about-open').click();
  const sheet = page.getByRole('dialog', { name: /About/ });
  await expect(sheet.getByTestId('about-hours')).toBeVisible();
  await expect(sheet.getByTestId('about-halal')).toHaveCount(0);
  await expect(sheet).not.toContainText(/halal|pork|lard/i);
  await expect(sheet).toContainText('Ask us about allergens.');
});

test('D11 item page says what it contains; the menu says to ask', async ({ page }) => {
  await openMenu(page);
  await expect(page.getByTestId('allergen-note')).toHaveText('Ask us about allergens.');
  await item(page, 'latte').locator('.item__main').click();
  await expect(page.getByTestId('item-sheet').getByTestId('item-allergens')).toHaveText(
    'Contains: Milk'
  );
  await page.keyboard.press('Escape');
  await item(page, 'americano').locator('.item__main').click();
  await expect(page.getByTestId('item-sheet')).toBeVisible();
  await expect(page.getByTestId('item-allergens')).toHaveCount(0);
});

test('D12 before Pay the cart says who is paid, how much, and through what', async ({ page }) => {
  await croissantCart(page);
  await expect(page.getByTestId('pay-to')).toHaveText(
    'You’ll pay RM 8.00 to Kopi Kinari (placeholder) via Test payment'
  );
});

test('D13 a price that changed since the menu loaded: confirm the new total before paying', async ({
  page
}) => {
  await croissantCart(page);
  await expect(page.getByTestId('cart-total')).toHaveText('RM 8.00');
  await editDb(page, `db.items.find(i => i.id === 'croissant').price_sen = 950;`);
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('price-changed')).toContainText(
    'Prices updated: new total RM 9.50'
  );
  await expect(page).toHaveURL(/\/cart$/);
  await expect(page.getByTestId('cart-total')).toHaveText('RM 9.50');
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  await expect(page.locator('main')).toContainText('RM 9.50');
});
