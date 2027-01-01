/**
 * QC6 quality inspection fixes (demo build): slim pay bar, privacy link, stale offline
 * error, iPad waiting times, item sheet button, BM legal chrome, checkout next step,
 * status page contact and cancelled wording, 200 % cart.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { editDb, fillName, item, openMenu, payTng, quickAdd, toCart } from './helpers.ts';

type Box = { x: number; y: number; width: number; height: number };
const box = async (l: Locator): Promise<Box> => (await l.boundingBox())!;

async function fourLines(page: Page) {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await quickAdd(page, 'currypuff', 'Curry Puff');
  await quickAdd(page, 'banana', 'Banana Bread');
  await quickAdd(page, 'kaya', 'Kaya Butter Toast');
  await toCart(page);
}

async function fullyVisibleLines(page: Page): Promise<number> {
  await page.evaluate(() => window.scrollTo(0, 0));
  const bar = await box(page.getByTestId('bottom-bar'));
  let n = 0;
  for (const line of await page.getByTestId('cart-line').all()) {
    const b = await box(line);
    if (b.y >= 0 && b.y + b.height <= bar.y + 0.5) n++;
  }
  return n;
}

for (const [device, viewport] of [
  ['iPhone SE', { width: 375, height: 667 }],
  ['iPhone 13', { width: 390, height: 844 }],
  ['Android 360', { width: 360, height: 800 }]
] as const) {
  test.describe(device, () => {
    test.use({ viewport });

    test(`Q6-1 four lines: at least two are fully visible above the pinned bar`, async ({
      page
    }) => {
      await fourLines(page);
      await expect(page.getByTestId('bottom-bar')).toHaveCSS('position', 'fixed');
      expect(await fullyVisibleLines(page)).toBeGreaterThanOrEqual(2);
    });
  });
}

test('Q6-1b the pinned bar is only total and Pay; method and agree line scroll with the page', async ({
  page
}) => {
  await fourLines(page);
  const bar = page.getByTestId('bottom-bar');
  await expect(bar.getByTestId('cart-total')).toBeVisible();
  await expect(bar.getByTestId('pay')).toHaveText('Pay RM 25.00 · Touch ’n Go');
  for (const id of ['pay-method', 'pay-to', 'pay-agree', 'pay-next']) {
    await expect(bar.getByTestId(id)).toHaveCount(0);
    await expect(page.locator('main').getByTestId(id)).toHaveCount(1);
  }
  await expect(page.getByTestId('pay-next')).toHaveText(
    'After paying you’ll get an order number. Keep the order page open to see when it’s Ready.'
  );
  await page.getByTestId('pay-duitnow').check({ force: true });
  await expect(bar.getByTestId('pay')).toHaveText('Pay RM 25.00 · DuitNow');
  // the switch sits in the content above the bar, clear of it once scrolled to
  await page.getByTestId('pay-method').scrollIntoViewIfNeeded();
  const m = await box(page.getByTestId('pay-method'));
  expect(m.y + m.height).toBeLessThanOrEqual((await box(bar)).y);
});

test('Q6-2 the pickup name field says what it is used for and links to Privacy', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  const use = page.getByTestId('name-use');
  await expect(use).toHaveText('Only used to call your order · Privacy');
  const link = use.getByRole('link', { name: 'Privacy' });
  const b = await box(link);
  expect(b.height).toBeGreaterThanOrEqual(44);
  expect(b.width).toBeGreaterThanOrEqual(44);
  await link.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Privacy Notice');
  await page.getByTestId('back').click();
  await expect(page).toHaveURL(/\/cart$/);
});

test('Q6-3 the "No connection" error goes away once the phone is back online', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Aisyah');
  await page.context().setOffline(true);
  await page.getByTestId('pay').click();
  await expect(page.getByTestId('checkout-error')).toContainText('No connection');
  await page.context().setOffline(false);
  await expect(page.getByTestId('checkout-error')).toHaveCount(0);
});

for (const width of [1024, 1080, 1366]) {
  test.describe(`iPad landscape ${width}`, () => {
    test.use({ viewport: { width, height: 810 } });

    test('Q6-4 no waiting time on a card is cut off', async ({ page }) => {
      await page.goto('/staff');
      await page.getByLabel('Email').fill('owner@example.test');
      await page.getByLabel('Password', { exact: true }).fill('demo');
      await page.getByRole('button', { name: 'Sign in' }).click();
      await expect(page.getByRole('tablist')).toBeVisible();
      const later = page.getByRole('button', { name: 'Not now' });
      if (await later.isVisible()) await later.click();
      await expect(page.getByTestId('card-age').first()).toBeVisible();
      for (const age of await page.getByTestId('card-age').all()) {
        const cut = await age.evaluate((el) => {
          const card = el.closest('article')!.getBoundingClientRect();
          const r = document.createRange();
          r.selectNodeContents(el);
          return (
            el.scrollWidth > el.clientWidth + 1 || r.getBoundingClientRect().right > card.right
          );
        });
        expect(cut, await age.innerText()).toBe(false);
      }
    });
  });
}

for (const width of [360, 375, 390]) {
  test.describe(`item sheet ${width}`, () => {
    test.use({ viewport: { width, height: 740 } });

    test('Q6-5 the Add button stays on one line', async ({ page }) => {
      await openMenu(page);
      await item(page, 'latte').locator('.item__main').click();
      const add = page.getByTestId('item-sheet').getByTestId('item-add');
      await expect(add).toContainText('RM 12.00');
      const rows = await add.evaluate((el) => {
        const r = document.createRange();
        r.selectNodeContents(el);
        const tops = [...r.getClientRects()].filter((c) => c.width > 1).map((c) => c.top);
        return Math.max(...tops) - Math.min(...tops);
      });
      expect(rows).toBeLessThan(10);
    });
  });
}

test('Q6-6 Bahasa Malaysia: the draft banner and footer links are translated too', async ({
  page
}) => {
  await page.goto('/legal/privacy');
  await page.getByTestId('lang-ms').click();
  await expect(page.getByTestId('draft-banner')).toHaveText('DRAF — belum disemak');
  const links = page.getByTestId('legal-links').getByRole('link');
  await expect(links).toHaveText(['Terma', 'Bayaran balik', 'Privasi']);
  await expect(page.getByTestId('policy')).toContainText('Versi berkod');
  await expect(page.getByTestId('policy')).not.toContainText('bergaram');
  await page.getByTestId('lang-en').click();
  await expect(page.getByTestId('draft-banner')).toHaveText('DRAFT — not yet reviewed');
  await expect(links).toHaveText(['Terms', 'Refunds', 'Privacy']);
});

test('Q6-8 status page: Call and WhatsApp; the cancelled page does not repeat itself', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Mei');
  const no = await payTng(page);
  const contact = page.getByTestId('order-contact');
  await expect(contact.getByRole('link', { name: 'Call' })).toHaveAttribute(
    'href',
    'tel:+60123456789'
  );
  await expect(contact.getByRole('link', { name: 'WhatsApp' })).toHaveAttribute(
    'href',
    'https://wa.me/60123456789'
  );
  await editDb(page, `db.orders.find((o) => o.order_no === '${no}').status = 'cancelled';`);
  await page.reload();
  await expect(page.getByTestId('order-status')).toHaveAttribute('data-status', 'cancelled');
  await expect(contact).toBeVisible();
  // the visible copy (the screen-reader status line is separate)
  const seen = await page.locator('main > :not([role="status"])').allInnerTexts();
  expect(seen.join(' ').match(/show this screen/gi)).toHaveLength(1);
  await expect(page.locator('main')).toContainText('Any money taken will be refunded.');
});

test.describe('200 % text', () => {
  test.use({ viewport: { width: 180, height: 320 } });

  test('Q6-9 full cart: tip, total and Pay button are not squeezed', async ({ page }) => {
    await openMenu(page);
    await quickAdd(page, 'croissant', 'Butter Croissant');
    await page.goto('/cart');
    const bar = page.getByTestId('bottom-bar');
    await expect(bar).toHaveCSS('position', 'static');
    await expect(page.getByTestId('pay-slim')).toBeVisible();
    // the price never breaks inside itself
    const total = await box(page.getByTestId('cart-total'));
    expect(total.height).toBeLessThan(50);
    // the tip gets a readable line length (not one or two words per line)
    const tip = await box(page.getByTestId('hint-cart').locator('p'));
    expect(tip.width).toBeGreaterThanOrEqual(110);
    // the Pay button is a rounded block, not a tall oval
    const pay = page.getByTestId('pay');
    expect((await box(pay)).height).toBeLessThanOrEqual(120);
    expect(
      await pay.evaluate((el) => parseFloat(getComputedStyle(el).borderRadius))
    ).toBeLessThanOrEqual(32);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      180
    );
  });
});
