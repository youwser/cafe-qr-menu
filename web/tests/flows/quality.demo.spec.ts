/**
 * Quality pass, customer phone (DEMO build; iPhone 13 + 360×640 Android projects).
 * Q1 icons · Q2 prices · Q3 extras above the fold · Q4 payment choice above Pay ·
 * Q5 category tab affordance · Q6 toast placement · Q7 About sheet (demo sample) ·
 * Q10 focus ring · Q11 mock pay page at 200 % text.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { fillName, item, openMenu, quickAdd, toCart } from './helpers.ts';

type Box = { x: number; y: number; width: number; height: number };
const box = async (l: Locator): Promise<Box> => (await l.boundingBox())!;
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// ---- Q1 -------------------------------------------------------------------------------
test('Q1 each kind of item has its own line drawing, picked from the item data', async ({
  page
}) => {
  await openMenu(page);
  const iconOf = (id: string) =>
    item(page, id).locator('[data-testid="item-pic"] svg').getAttribute('data-icon');
  const expected: Record<string, string> = {
    espresso: 'shot', // espresso / small cup
    latte: 'latte', // milk coffee
    kopipeng: 'glass', // iced glass
    earlgrey: 'pot', // tea pot
    jasmine: 'teacup', // tea cup
    kopio: 'kopi', // kopitiam cup and saucer
    tehtarik: 'kopi',
    matcha: 'leaf', // matcha
    choc: 'choc', // chocolate
    yuzu: 'sparkle', // sparkling / citrus
    croissant: 'croissant',
    kaya: 'toast', // bread / toast
    banana: 'loaf',
    currypuff: 'puff',
    basque: 'cake',
    cookie: 'cookie',
    eggs: 'egg',
    oat: 'bottle' // add-on bottle
  };
  for (const [id, icon] of Object.entries(expected)) expect(await iconOf(id), id).toBe(icon);
  // the drawings really differ (no two names fall back to the same picture)
  const markup = new Map<string, string>();
  for (const [id, icon] of Object.entries(expected)) {
    markup.set(icon, await item(page, id).locator('[data-testid="item-pic"] svg').innerHTML());
  }
  expect(new Set(markup.values()).size).toBe(markup.size);
});

// ---- Q2 -------------------------------------------------------------------------------
test('Q2 prices stand on their own: not in the grey description, weight 500, aligned', async ({
  page
}) => {
  await openMenu(page);
  const rights = new Set<number>();
  for (const id of ['espresso', 'latte', 'kopipeng', 'croissant', 'eggs']) {
    const row = item(page, id);
    const price = row.getByTestId('item-price');
    await expect(price).toHaveText(/^RM \d+\.\d{2}$/);
    const style = await price.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        weight: s.fontWeight,
        color: s.color,
        inDesc: !!el.closest('.desc, .sub')
      };
    });
    expect(style.weight, id).toBe('500');
    expect(style.inDesc, id).toBe(false);
    expect(style.color, id).toBe('rgb(58, 46, 38)'); // --ink, not the grey --ink2
    const desc = row.locator('.desc');
    if (await desc.count()) expect(overlaps(await box(price), await box(desc)), id).toBe(false);
    const b = await box(price);
    rights.add(Math.round(b.x + b.width));
  }
  // one right-aligned price column
  expect(rights.size).toBe(1);
});

// ---- Q3 -------------------------------------------------------------------------------
test('Q3 item page: every extra is visible without scrolling on a 390×844 phone', async ({
  page
}, info) => {
  test.skip(info.project.name !== 'demo-iphone13', 'iPhone 13 (390×844) requirement');
  // The device preset's viewport is Safari's area with both toolbars (390×664); the
  // requirement is the full 390×844 screen (Safari with its toolbar collapsed is ~750).
  await page.setViewportSize({ width: 390, height: 844 });
  await openMenu(page);
  await item(page, 'latte').locator('.item__main').click();
  const sheet = page.getByTestId('item-sheet');
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(600); // entrance motion
  const foot = await box(sheet.locator('.sheet__foot'));
  const extras = sheet.getByRole('checkbox');
  await expect(extras).toHaveCount(4);
  for (let i = 0; i < 4; i++) {
    const e = extras.nth(i);
    const label = await box(e.locator('xpath=ancestor::label[1]'));
    expect(label.y, `extra ${i}`).toBeGreaterThanOrEqual(0);
    expect(label.y + label.height, `extra ${i} above the Add bar`).toBeLessThanOrEqual(foot.y);
  }
  // scroll position untouched: nothing was scrolled to get there
  expect(await sheet.locator('.sheet__scroll').evaluate((el) => el.scrollTop)).toBe(0);
  // still a choice the customer makes on the page: tap an extra, the price follows
  await sheet.getByRole('checkbox', { name: /Oat milk/ }).check();
  await expect(sheet.getByTestId('item-add')).toContainText('RM 14.00');
});

// ---- Q4 -------------------------------------------------------------------------------
test('Q4 cart: the payment choice sits directly above Pay and matches its label', async ({
  page
}) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  const pay = page.getByTestId('pay');
  const methods = page.getByTestId('pay-method');
  await expect(methods).toBeInViewport();
  await expect(pay).toBeInViewport();
  const m = await box(methods);
  const p = await box(pay);
  expect(m.y + m.height).toBeLessThanOrEqual(p.y);
  expect(p.y - (m.y + m.height)).toBeLessThanOrEqual(24);
  await expect(pay).toContainText('Touch ’n Go');
  await expect(page.getByTestId('pay-tng')).toBeChecked();
  await page.getByTestId('pay-fpx').check();
  await expect(pay).toContainText('FPX');
  // still right there after scrolling the page
  await page.mouse.wheel(0, 400);
  await expect(methods).toBeInViewport();
});

// ---- Q5 -------------------------------------------------------------------------------
test('Q5 category tabs: edge fade, a partly visible next tab, active tab kept in view', async ({
  page
}) => {
  await openMenu(page);
  const nav = page.getByTestId('cat-tabs');
  await expect(nav).toHaveAttribute('data-more-end', 'true');
  await expect(nav).toHaveAttribute('data-more-start', 'false');
  const mask = await nav.evaluate((el) => {
    const s = getComputedStyle(el);
    return s.maskImage || s.webkitMaskImage;
  });
  expect(mask).toContain('gradient');
  // a tab is cut by the right edge: you can see there is more
  const n = await box(nav);
  const cut = await nav.locator('a').evaluateAll(
    (as, right) =>
      as.filter((a) => {
        const r = a.getBoundingClientRect();
        return r.left < right - 12 && r.right > right;
      }).length,
    n.x + n.width
  );
  expect(cut).toBeGreaterThanOrEqual(1);
  // scroll the page down to the last category: its tab becomes active and fully visible
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const last = nav.locator('a[data-cat="addon"]');
  await expect(last).toHaveAttribute('aria-current', 'true');
  await expect
    .poll(async () => {
      const a = await box(last);
      const v = await box(nav);
      return a.x >= v.x - 1 && a.x + a.width <= v.x + v.width + 1;
    })
    .toBe(true);
  await expect(nav).toHaveAttribute('data-more-start', 'true');
});

// ---- Q6 -------------------------------------------------------------------------------
test('Q6 "Added" toast docks above the cart bar, short, never over the rows', async ({ page }) => {
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await page.getByTestId('toast').waitFor({ state: 'detached', timeout: 3000 });
  // put a row right above the cart bar, then add it
  const bar = page.getByTestId('cart-bar');
  const row = item(page, 'kaya');
  await row.scrollIntoViewIfNeeded();
  await page.evaluate(
    ([sel, barTop]) => {
      const r = document.querySelector(sel)!.getBoundingClientRect();
      window.scrollBy(0, r.bottom - barTop + 4);
    },
    ['li[data-item-id="kaya"]', (await box(bar)).y] as const
  );
  await row.getByTestId('quick-add').click();
  const toast = page.getByTestId('toast');
  await expect(toast).toHaveText('Added Kaya Butter Toast');
  await page.waitForTimeout(450); // let the toast slide-in and the bar's bounce finish
  const t = await box(toast);
  const b = await box(bar);
  expect(t.y + t.height, 'above the bar').toBeLessThanOrEqual(b.y);
  expect(b.y - (t.y + t.height), 'docked on the bar').toBeLessThanOrEqual(16);
  // the row just tapped stays fully visible, clear of the toast and the bar
  const r = await box(row);
  expect(overlaps(r, t)).toBe(false);
  expect(r.y + r.height).toBeLessThanOrEqual(t.y);
  // nothing tappable on the menu is under the toast
  const under = await page.evaluate(
    ({ x, y, width, height }) =>
      [
        [x + 4, y + height / 2],
        [x + width / 2, y + height / 2],
        [x + width - 4, y + height / 2]
      ].map(([px, py]) => !!document.elementFromPoint(px!, py!)?.closest('li[data-item-id]')),
    t
  );
  expect(under).toEqual([false, false, false]);
  // short: gone within 2 s
  await expect(toast).toHaveCount(0, { timeout: 2000 });
});

// ---- Q7 -------------------------------------------------------------------------------
test('Q7 About sheet from the menu header (demo shows labelled sample info)', async ({ page }) => {
  await openMenu(page);
  const open = page.getByTestId('about-open');
  await expect(open).toBeVisible();
  const ob = await box(open);
  expect(ob.height).toBeGreaterThanOrEqual(44);
  expect(ob.width).toBeGreaterThanOrEqual(44);
  await open.click();
  const sheet = page.getByRole('dialog', { name: /About/ });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('about-sample')).toHaveText(/sample/i);
  // no certificate number, so nothing about halal
  await expect(sheet.getByTestId('about-halal')).toHaveCount(0);
  await expect(sheet.getByTestId('about-hours')).toBeVisible();
  await expect(sheet.getByTestId('about-location')).toBeVisible();
  await expect(sheet.getByRole('link', { name: /Open in maps/ })).toHaveAttribute(
    'href',
    /^https:\/\//
  );
  await expect(sheet.getByRole('link', { name: /Call/ })).toHaveAttribute('href', /^tel:\+?\d+$/);
  await expect(sheet.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute(
    'href',
    /^https:\/\/wa\.me\/\d+$/
  );
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await expect(open).toBeFocused();
});

// ---- Q10 ------------------------------------------------------------------------------
function contrast(fg: string, bg: string): number {
  const lum = (c: string) => {
    const [r, g, b] = c
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map(Number);
    const ch = (v: number) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * ch(r!) + 0.7152 * ch(g!) + 0.0722 * ch(b!);
  };
  const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x);
  return (a! + 0.05) / (b! + 0.05);
}

/** Focus `l` (keyboard modality) and read the ring drawn on `on` (default: itself). */
async function ring(page: Page, l: Locator, on: Locator = l) {
  await page.keyboard.press('Shift'); // keyboard modality: :focus-visible applies
  await l.focus();
  return on.evaluate((el) => {
    const s = getComputedStyle(el);
    // the page colour behind the control
    let p: Element | null = el.parentElement;
    let bg = 'rgb(244, 238, 227)';
    while (p) {
      const c = getComputedStyle(p).backgroundColor;
      if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') {
        bg = c;
        break;
      }
      p = p.parentElement;
    }
    return {
      style: s.outlineStyle,
      width: parseFloat(s.outlineWidth),
      color: s.outlineColor,
      bg
    };
  });
}

test('Q10 a clear 2 px focus ring (AA against the background) on inputs and controls', async ({
  page
}) => {
  await openMenu(page);
  // the search pill carries the ring of the field inside it
  const search = await ring(page, page.getByRole('searchbox').first(), page.locator('.search'));
  expect(search.style, 'search').toBe('solid');
  expect(search.width, 'search').toBeGreaterThanOrEqual(2);
  expect(contrast(search.color, search.bg), 'search').toBeGreaterThanOrEqual(3);
  const targets: [string, Locator][] = [
    ['tab', page.getByTestId('cat-tabs').locator('a').first()],
    ['add', item(page, 'croissant').getByTestId('quick-add')]
  ];
  for (const [name, l] of targets) {
    const r = await ring(page, l);
    expect(r.style, name).toBe('solid');
    expect(r.width, name).toBeGreaterThanOrEqual(2);
    expect(contrast(r.color, r.bg), name).toBeGreaterThanOrEqual(3);
  }
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  for (const [name, l] of [
    ['pickup name', page.getByTestId('pickup-name')],
    ['order note', page.getByTestId('order-note')]
  ] as const) {
    const r = await ring(page, l);
    expect(r.style, name).toBe('solid');
    expect(r.width, name).toBeGreaterThanOrEqual(2);
    expect(contrast(r.color, r.bg), name).toBeGreaterThanOrEqual(3);
  }
});

// ---- Q11 ------------------------------------------------------------------------------
test('Q11 mock pay page at 200 % text: Pay is visible, not covered, and tappable', async ({
  browser
}, info) => {
  const use = info.project.use as Record<string, unknown> & {
    viewport: { width: number; height: number };
    deviceScaleFactor?: number;
  };
  const ctx = await browser.newContext({
    ...use,
    viewport: {
      width: Math.round(use.viewport.width / 2),
      height: Math.round(use.viewport.height / 2)
    },
    deviceScaleFactor: 2 * (use.deviceScaleFactor ?? 1)
  });
  const page = await ctx.newPage();
  await openMenu(page);
  await quickAdd(page, 'croissant', 'Butter Croissant');
  await toCart(page);
  await fillName(page, 'Big');
  await page.getByTestId('pay').click();
  await expect(page).toHaveURL(/\/pay\/mock\//);
  const pay = page.getByTestId('mock-pay');
  await expect(pay).toBeVisible({ timeout: 5000 });
  // the page fits the screen (else the phone zooms out and taps land elsewhere)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    Math.round(use.viewport.width / 2)
  );
  await page.waitForTimeout(400); // the wallet step settles
  await pay.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  // the centre of the button is the button (no footer / bar on top of it)
  const b = await box(pay);
  const hit = await page.evaluate(
    ([x, y]) => {
      const el = document.elementFromPoint(x!, y!);
      return el?.closest('[data-testid="mock-pay"]')
        ? true
        : (el?.outerHTML.slice(0, 120) ?? 'none');
    },
    [b.x + b.width / 2, b.y + b.height / 2]
  );
  expect(hit).toBe(true);
  await pay.click(); // a real tap, with Playwright's own hit-target check
  await expect(page).toHaveURL(/\/order\//);
  await ctx.close();
});
