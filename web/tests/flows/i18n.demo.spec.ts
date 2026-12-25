/**
 * The ordering screens in Bahasa Malaysia and 中文 (demo build, iPhone 13 and 360×640).
 * I18N_SHOTS=<dir> also saves a screenshot of each main screen.
 */
import { expect, test, type Page } from '@playwright/test';
import { en } from '../../src/lib/i18n/en.ts';
import { ms } from '../../src/lib/i18n/ms.ts';
import { zh } from '../../src/lib/i18n/zh.ts';
import { DEMO_ITEMS } from '../../src/lib/demo/menu-data.ts';
import { scan } from '../a11y/axe.ts';
import { item, noSideways } from './helpers.ts';

const SHOTS = process.env.I18N_SHOTS;
const WORDS = {
  ms: { dict: ms, html: 'ms', latte: 'Latte', coffee: 'Kopi' },
  zh: { dict: zh, html: 'zh-Hans', latte: '拿铁', coffee: '咖啡' }
} as const;

/** Text that is data or a brand, not a UI string: it stays as stored. */
const STORED = [
  ...DEMO_ITEMS.map((i) => i.description),
  'Sample: Tue–Sun, 7:30 am – 2 pm',
  'Closed on Mondays',
  'Sample: Jalan Kinari, outside Block C (blue truck)',
  'Test payment',
  // the English document's own title under the Chinese screen
  'Refund Policy',
  'Kopi Kinari (placeholder)',
  // allergens stay as stored
  ...DEMO_ITEMS.flatMap((i) => (i.allergens ? [i.allergens] : []))
];

/** Everything a customer can read or hear on the page. */
const pageText = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const root = document.querySelector('dialog[open]') ?? document.body;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const el = walk.currentNode.parentElement!;
      // the language names are each in their own language on purpose
      if (el.closest('script, style, select, .lsel, .langs')) continue;
      if (el.closest('[data-testid="policy"]')) continue;
      if (!el.checkVisibility() && !el.closest('.sr-only')) continue;
      out.push(walk.currentNode.textContent!);
    }
    for (const el of root.querySelectorAll('[aria-label], [placeholder]')) {
      if (!el.checkVisibility()) continue;
      out.push(el.getAttribute('aria-label') ?? '', el.getAttribute('placeholder') ?? '');
    }
    out.push(document.title);
    return out.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  });

async function noEnglish(page: Page, lang: 'ms' | 'zh', screen: string) {
  const texts = await pageText(page);
  let left: string[];
  if (lang === 'zh') {
    const allowed =
      /Touch ['’]n Go|eWallet|FPX|TNG|Kopi Kinari|WhatsApp|SSM|RM|app|web\/\.env\S*|A\d{3}|latte|teh|croissant|zzzz/g;
    left = texts
      .map((s) => STORED.reduce((t, x) => t.split(x).join(''), s))
      .filter((s) => /[A-Za-z]{2,}/.test(s.replace(allowed, '').replace(/demo-\w+|\bAli\b/g, '')));
  } else {
    // Malay: no English UI string (one that Malay words differently) on screen
    const english = new Set<string>(
      Object.entries(en)
        .filter(([k, v]) => {
          const other = ms[k as keyof typeof en];
          return other !== undefined && other !== v && !v.includes('{');
        })
        .map(([, v]) => v)
    );
    // item names have no Malay text in the data: they stay as stored ("Oat milk")
    const stored = new Set(DEMO_ITEMS.map((i) => i.name));
    left = texts.filter((s) => english.has(s) && !stored.has(s));
  }
  expect(left, `${screen}: English left`).toEqual([]);
}

async function check(page: Page, lang: 'ms' | 'zh', screen: string) {
  await expect(page.locator('html')).toHaveAttribute('lang', WORDS[lang].html);
  await noEnglish(page, lang, screen);
  await noSideways(page);
  await scan(page, `${screen} (${lang})`);
  if (SHOTS && test.info().project.name.includes('iphone')) {
    await page.screenshot({ path: `${SHOTS}/${lang}-${screen}.png` });
  }
}

async function choose(page: Page, lang: 'en' | 'ms' | 'zh') {
  await page.getByTestId('lang-select').selectOption(lang);
}

test('the choice is offered in each language’s own name and remembered', async ({ page }) => {
  await page.goto('/');
  const select = page.getByTestId('lang-select');
  await expect(select.locator('option')).toHaveText(['English', 'Bahasa Malaysia', '中文']);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  const box = (await select.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.width).toBeGreaterThanOrEqual(44);

  await choose(page, 'zh');
  await expect(item(page, 'latte')).toContainText('拿铁');
  await page.reload();
  await expect(item(page, 'latte')).toContainText('拿铁');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-Hans');
  await choose(page, 'en');
  await expect(item(page, 'latte')).toContainText('Latte');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('staff screens stay English and keep the original item names', async ({ page }) => {
  await page.goto('/');
  await choose(page, 'zh');
  await expect(item(page, 'latte')).toContainText('拿铁');
  await page.goto('/staff');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.getByLabel('Email').fill('owner@example.com');
  await page.getByLabel('Password', { exact: true }).fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('main')).toContainText(/Latte|Americano|Kopi/);
  await expect(page.getByRole('main')).not.toContainText(/拿铁|美式咖啡/);
});

for (const [browser, lang] of [
  ['ms-MY', 'ms'],
  ['zh-CN', 'zh']
] as const) {
  test.describe(`first visit with a ${browser} phone`, () => {
    test.use({ locale: browser });
    test(`starts in ${lang} without a tap`, async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('lang', WORDS[lang].html);
      await expect(page.getByTestId('lang-select')).toHaveValue(lang);
    });
  });
}

for (const lang of ['ms', 'zh'] as const) {
  const w = WORDS[lang];

  test(`an order from menu to collected, in ${lang}`, async ({ page }) => {
    await page.goto('/');
    await choose(page, lang);
    await expect(item(page, 'latte')).toContainText(w.latte);
    await expect(page.getByRole('heading', { name: w.coffee, exact: true })).toBeVisible();
    await check(page, lang, '1-menu');

    await item(page, 'latte').locator('.item__main').click();
    const sheet = page.getByTestId('item-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole('heading', { level: 2 })).toHaveText(w.latte);
    await check(page, lang, '2-item');
    await sheet.getByTestId('item-add').click();
    await expect(sheet).toBeHidden();
    await item(page, 'croissant').getByTestId('quick-add').click();

    await page.getByTestId('cart-bar').click();
    await expect(page.getByTestId('pay')).toBeEnabled();
    await expect(page.getByTestId('cart-line').first()).toContainText(w.latte);
    await page.getByTestId('pickup-name').fill('Ali');
    await check(page, lang, '3-cart');
    await page.getByTestId('pay').click();

    await expect(page.getByTestId('mock-pay')).toBeVisible();
    await check(page, lang, '4-pay');
    await page.getByTestId('mock-pay').click();
    await expect(page).toHaveURL(/\/order\/[0-9a-f]{48}$/);
    await expect(page.getByTestId('order-no')).toHaveText(/^A\d{3,}$/);
    await expect(page.getByTestId('status-line')).toHaveText(w.dict['statusMsg.received']!);
    await page.locator('button.sumrow').click();
    await expect(page.locator('#order-lines')).toContainText(w.latte);
    await check(page, lang, '5-status');
    for (const s of ['preparing', 'ready', 'collected'] as const) {
      await page.getByTestId('demo-advance').click();
      await expect(page.getByTestId('status-line')).toHaveText(w.dict[`statusMsg.${s}`]!);
      if (s === 'ready') await check(page, lang, '6-ready');
    }
  });

  test(`empty cart, search, About, failed payment and policies in ${lang}`, async ({ page }) => {
    await page.goto('/');
    await choose(page, lang);
    await page.getByTestId('about-open').click();
    await check(page, lang, '7-about');
    await page.keyboard.press('Escape');
    await page.getByRole('searchbox').fill('zzzz');
    await expect(page.getByTestId('no-results')).toBeVisible();
    await check(page, lang, '8-no-results');
    await page.goto('/cart');
    await expect(page.getByTestId('cart-empty')).toBeVisible();
    await check(page, lang, '9-empty-cart');
    await page.goto('/');
    await item(page, 'croissant').getByTestId('quick-add').click();
    await page.getByTestId('cart-bar').click();
    await page.getByTestId('pickup-name').fill('Ali');
    await page.getByTestId('pay').click();
    await page.getByTestId('mock-fail').click();
    await expect(page.getByTestId('mock-failed')).toContainText(w.dict['mock.notCharged']!);
    await check(page, lang, '10-pay-failed');
    await page.goto('/legal/refund');
    await expect(page.getByTestId('policy')).toHaveAttribute('lang', lang === 'ms' ? 'ms' : 'en');
    await expect(page.getByTestId('english-only')).toHaveCount(lang === 'zh' ? 1 : 0);
    await check(page, lang, '11-policy');
  });

  test(`${lang}: nothing scrolls sideways on an iPhone SE or at 200% text`, async ({ page }) => {
    for (const [size, font] of [
      [320, '100%'],
      [320, '200%'],
      [375, '200%']
    ] as const) {
      await page.setViewportSize({ width: size, height: size === 320 ? 568 : 667 });
      const big = async () => {
        if (font !== '100%') {
          await page.addStyleTag({ content: `html { font-size: ${font} !important; }` });
        }
        await noSideways(page);
      };
      await page.goto('/');
      await choose(page, lang);
      await expect(item(page, 'latte')).toContainText(w.latte);
      await big();
      await item(page, 'latte').locator('.item__main').click();
      await expect(page.getByTestId('item-sheet')).toBeVisible();
      await noSideways(page);
      await page.getByTestId('item-sheet').getByTestId('item-add').click();
      await page.getByTestId('cart-bar').click();
      await expect(page.getByTestId('pay')).toBeVisible();
      await noSideways(page);
      if (SHOTS && font === '200%' && size === 320) {
        await page.screenshot({ path: `${SHOTS}/${lang}-cart-se-200pct.png` });
      }
      await page.getByTestId('pickup-name').fill('Ali');
      // a tap just after the page moved is ignored on purpose (tapguard): tap again
      await expect(async () => {
        await page.getByTestId('pay').click();
        await expect(page.getByTestId('mock-pay')).toBeVisible({ timeout: 3000 });
      }).toPass();
      await page.getByTestId('mock-pay').click();
      await expect(page.getByTestId('order-no')).toBeVisible();
      await big();
      await page.evaluate(() => localStorage.clear());
    }
  });
}
