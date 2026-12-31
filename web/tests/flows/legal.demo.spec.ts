/**
 * Policy pages, seller block and the links to them (demo build, iPhone 13 and 360×640).
 */
import { expect, test, type Page } from '@playwright/test';

const PAGES = [
  { path: '/legal/privacy', en: 'Privacy Notice', ms: 'Notis Privasi' },
  { path: '/legal/refund', en: 'Refund Policy', ms: 'Polisi Bayaran Balik' },
  { path: '/legal/terms', en: 'Terms of Sale', ms: 'Terma Jualan' }
];

const item = (page: Page, id: string) => page.locator(`li[data-item-id="${id}"]`);
const h1 = (page: Page) => page.getByRole('heading', { level: 1 });
/** Page is no wider than the screen. */
const reflows = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function tall(page: Page, locator: ReturnType<Page['locator']>) {
  for (const el of await locator.all()) {
    const box = (await el.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
}

async function toCart(page: Page) {
  await page.goto('/');
  await item(page, 'croissant').getByTestId('quick-add').click();
  await page.getByTestId('cart-bar').click();
  await expect(page.getByTestId('pay')).toBeVisible();
}

for (const p of PAGES) {
  test(`${p.path}: English and Bahasa Malaysia, remembered`, async ({ page }) => {
    await page.goto(p.path);
    await expect(h1(page)).toHaveText(p.en);
    await expect(page.getByTestId('draft-banner')).toHaveText('DRAFT — not yet reviewed');
    await expect(page.getByTestId('lang-en')).toHaveAttribute('aria-pressed', 'true');
    await tall(page, page.locator('.langs button'));
    await page.getByTestId('lang-ms').click();
    await expect(h1(page)).toHaveText(p.ms);
    await expect(page.getByTestId('policy')).toHaveAttribute('lang', 'ms');
    await expect(page).toHaveTitle(`${p.ms} · Kopi Kinari`);
    await page.reload();
    await expect(h1(page)).toHaveText(p.ms);
    await page.getByTestId('lang-en').click();
    await expect(h1(page)).toHaveText(p.en);
  });

  test(`${p.path}: 200% text reflows in both languages`, async ({ page }) => {
    await page.goto(p.path);
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    for (const lang of ['en', 'ms']) {
      await page.getByTestId(`lang-${lang}`).click();
      await expect(h1(page)).toBeVisible();
      expect(await reflows(page)).toBe(true);
    }
  });
}

test('menu footer links to all three pages; Back returns to the menu', async ({ page }) => {
  for (const [name, p] of [
    ['Terms', PAGES[2]!],
    ['Refunds', PAGES[1]!],
    ['Privacy', PAGES[0]!]
  ] as const) {
    await page.goto('/');
    const foot = page.getByTestId('site-foot');
    await expect(foot.getByTestId('seller-info')).toContainText(/SSM no\.\s*To be provided/);
    await tall(page, foot.getByRole('link'));
    await foot.getByRole('link', { name }).click();
    await expect(h1(page)).toHaveText(p.en);
    await page.getByTestId('back').click();
    await expect(page).toHaveURL(/\/$/);
  }
});

test('About sheet has the seller block and links, and leaves no scroll lock', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('about-open').click();
  const sheet = page.getByRole('dialog', { name: /About/ });
  await expect(sheet.getByTestId('seller-info')).toContainText('+60 12-345 6789');
  await tall(page, sheet.getByTestId('legal-links').getByRole('link'));
  await sheet.getByRole('link', { name: 'Privacy' }).click();
  await expect(h1(page)).toHaveText('Privacy Notice');
  await expect(page.locator('html')).not.toHaveClass(/is-locked/);
});

test('cart: agreement line above Pay, seller block, Back returns to the cart', async ({ page }) => {
  await toCart(page);
  const agree = page.getByTestId('pay-agree');
  await expect(agree).toHaveText('By paying you agree to the Terms and Refund policy');
  await tall(page, agree.getByRole('link'));
  // once scrolled to, the links are clear of the pinned bar (no taps meant for Pay)
  await agree.scrollIntoViewIfNeeded();
  const bar = (await page.getByTestId('bottom-bar').boundingBox())!;
  for (const a of await agree.getByRole('link').all()) {
    const b = (await a.boundingBox())!;
    expect(b.y + b.height).toBeLessThanOrEqual(bar.y + 0.5);
  }
  await expect(page.getByTestId('site-foot').getByTestId('seller-info')).toBeVisible();
  await agree.getByRole('link', { name: 'Refund policy' }).click();
  await expect(h1(page)).toHaveText('Refund Policy');
  await page.getByTestId('back').click();
  await expect(page).toHaveURL(/\/cart$/);
  await agree.getByRole('link', { name: 'Terms' }).click();
  await expect(h1(page)).toHaveText('Terms of Sale');
});

test('menu and cart footers reflow at 200% text', async ({ page }) => {
  await toCart(page);
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  expect(await reflows(page)).toBe(true);
  await page.getByTestId('back').click();
  await expect(page.getByTestId('site-foot')).toBeVisible();
  expect(await reflows(page)).toBe(true);
});
