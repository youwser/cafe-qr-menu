/**
 * Inspector review qc2, owner iPad (DEMO build, landscape + portrait):
 * #3 paused banner on the board · #4 NOT PAID pill · #5 the toast never covers a control ·
 * #6 Undo after Mark paid · #7 To make strip capped at 2 rows, 3 columns in landscape ·
 * #9 confirm before pausing, undo after sold out · #12 one-line card header, shift prompt
 * dismissed for the business day.
 * Seed (today): New = A010 Hafiz (TNG), A011 Walk-in (unpaid cash), A012 Siti.
 */
import type { Page } from '@playwright/test';
import { card, editDbSilently, expect, readDb, signIn, test } from './helpers.ts';

function lum(c: string): number {
  const [r, g, b] = c
    .match(/[\d.]+/g)!
    .slice(0, 3)
    .map(Number);
  const ch = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r!) + 0.7152 * ch(g!) + 0.0722 * ch(b!);
}
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

async function simulate(page: Page, n: number) {
  for (let i = 0; i < n; i++)
    await page.getByRole('button', { name: 'Simulate online order' }).click();
}

/**
 * Buttons / links on the page whose VISIBLE part (clipped to the scrolling area and the
 * screen) lies under the toast.
 */
const coveredByToast = (page: Page) =>
  page.evaluate(() => {
    const t = document.querySelector('[data-testid="toast"]')?.getBoundingClientRect();
    if (!t) return ['no toast'];
    const box = document.querySelector('[data-testid="board-scroll"]')?.getBoundingClientRect();
    const clip = {
      top: Math.max(0, box?.top ?? 0),
      bottom: Math.min(innerHeight, box?.bottom ?? innerHeight)
    };
    return [...document.querySelectorAll<HTMLElement>('main button, main a[href]')]
      .filter((e) => {
        const r = e.getBoundingClientRect();
        if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') return false;
        const top = Math.max(r.top, clip.top);
        const bottom = Math.min(r.bottom, clip.bottom);
        if (bottom <= top) return false; // scrolled out of sight
        return bottom > t.top && top < t.bottom && r.right > t.left && r.left < t.right;
      })
      .map((e) => e.getAttribute('aria-label') ?? e.textContent?.trim() ?? e.tagName);
  });

test('QC2-3 paused online orders: banner on the board with one-tap Turn on, dot on Menu', async ({
  page
}) => {
  await signIn(page);
  const banner = page.getByTestId('paused-banner');
  const dot = page.getByTestId('menu-paused-dot');
  await expect(banner).toHaveCount(0);
  await expect(dot).toHaveCount(0);

  // paused elsewhere (another device / earlier): the board says so after a refresh
  await editDbSilently(page, 'db.settings.onlinePaused = true;');
  await page.reload();
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('Online orders paused');
  await expect(dot).toBeVisible();
  // the banner sits above the tabs, where it is seen before any card
  const bb = (await banner.boundingBox())!;
  const tabs = (await page.getByRole('tablist').boundingBox())!;
  expect(bb.y + bb.height).toBeLessThanOrEqual(tabs.y);

  const on = banner.getByRole('button', { name: 'Turn on' });
  const box = (await on.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  await on.click();
  await expect(page.getByTestId('toast')).toContainText('Online orders are on again');
  await expect(banner).toHaveCount(0);
  await expect(dot).toHaveCount(0);
  expect((await readDb(page)).settings.onlinePaused).toBe(false);
});

test('QC2-4 unpaid cash: solid red NOT PAID pill with an icon, unlike Paid in any colour vision', async ({
  page
}) => {
  await signIn(page);
  const unpaid = card(page, 'A011').getByTestId('pay-badge');
  const paid = card(page, 'A010').getByTestId('pay-badge');
  await expect(unpaid).toHaveText('Not paid · Cash');
  await expect(paid).toHaveText('Paid · TNG');
  expect(await unpaid.evaluate((e) => getComputedStyle(e).textTransform)).toBe('uppercase');
  await expect(unpaid.locator('svg')).toHaveCount(1);
  await expect(paid.locator('svg')).toHaveCount(0);
  const style = (l: typeof unpaid) =>
    l.evaluate((e) => {
      const s = getComputedStyle(e);
      return { bg: s.backgroundColor, fg: s.color, size: parseFloat(s.fontSize) };
    });
  const u = await style(unpaid);
  const p = await style(paid);
  expect(u.fg).toBe('rgb(255, 255, 255)');
  expect(contrast(u.fg, u.bg)).toBeGreaterThanOrEqual(7);
  // told apart by lightness alone (what deuteranopia keeps): dark pill vs light pill
  expect(contrast(u.bg, p.bg)).toBeGreaterThanOrEqual(4.5);
  expect(u.size).toBeGreaterThanOrEqual(14);
});

test('QC2-5 the Undo toast never covers a button on the board', async ({ page }) => {
  await signIn(page);
  await page.waitForTimeout(700); // tap guard after "Not now"
  await simulate(page, 10);
  await expect(page.getByTestId('order-card')).toHaveCount(13);
  await card(page, 'A010').getByTestId('advance').click();
  const toast = page.getByTestId('toast');
  await expect(toast).toContainText('#A010 moved to Preparing');
  await page.waitForTimeout(450); // entrance motion
  expect(await coveredByToast(page)).toEqual([]);
  // scrolled to the middle and to the end of the board: still nothing under it
  for (const where of ['middle', 'end'] as const) {
    await page.evaluate((w) => {
      const s = document.scrollingElement!;
      const box = document.querySelector('[data-testid="board-scroll"]') ?? s;
      box.scrollTop = w === 'end' ? box.scrollHeight : box.scrollHeight / 2 - innerHeight / 2;
    }, where);
    await page.waitForTimeout(100);
    expect(await coveredByToast(page), where).toEqual([]);
  }
  // the last card's buttons can be scrolled clear of the toast
  const last = page.getByTestId('order-card').last().getByTestId('advance');
  await last.scrollIntoViewIfNeeded();
  const lb = (await last.boundingBox())!;
  const tb = (await toast.boundingBox())!;
  expect(lb.y + lb.height).toBeLessThanOrEqual(tb.y);
});

test('QC2-6 Mark paid can be undone from its toast (server window 60 s)', async ({ page }) => {
  await signIn(page);
  await page.waitForTimeout(700); // tap guard after "Not now"
  const c = card(page, 'A011');
  await c.getByRole('button', { name: /Mark paid/ }).click();
  await page.getByRole('button', { name: /Yes, I have RM/ }).click(); // money needs a confirm
  await expect(c.getByTestId('pay-badge')).toHaveText('Paid · Cash');
  const toast = page.getByTestId('toast');
  await expect(toast).toContainText('#A011 marked paid');
  await page.waitForTimeout(700); // tap guard: a separate, deliberate tap
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(c.getByTestId('pay-badge')).toHaveText('Not paid · Cash');
  await expect(toast).toContainText('#A011 back to not paid');
  await expect(c.getByRole('button', { name: /Mark paid/ })).toBeVisible();
  const row = (await readDb(page)).orders.find((o) => o.order_no === 'A011')!;
  expect(row.cash_pending).toBe(true);
});

test('QC2-7 busy board: To make capped at 2 rows with "+N more"; 3 columns in landscape', async ({
  page
}) => {
  await signIn(page);
  await simulate(page, 14);
  await page.waitForTimeout(800); // arrival motion
  const strip = page.getByTestId('to-make');
  const rows = () =>
    strip.evaluate((el) => {
      const tops = [...el.querySelectorAll<HTMLElement>('li')]
        .filter((li) => li.offsetParent !== null)
        .map((li) => Math.round(li.getBoundingClientRect().top));
      return new Set(tops).size;
    });
  expect(await rows()).toBeLessThanOrEqual(2);
  const more = page.getByTestId('to-make-more');
  await expect(more).toBeVisible();
  await expect(more).toHaveText(/^\+\d+ more$/);
  await expect(more).toHaveAttribute('aria-expanded', 'false');
  // every chip is still counted (hidden ones stay in the strip for screen readers)
  const all = await strip.getByTestId('to-make-item').count();
  const hidden = Number(/\+(\d+)/.exec((await more.textContent())!)![1]);
  const visible = await strip.getByTestId('to-make-item').filter({ visible: true }).count();
  expect(visible + hidden).toBe(all);
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  expect(await rows()).toBeGreaterThan(2);
  await expect(more).toHaveText('Show less');
  await more.click();
  expect(await rows()).toBeLessThanOrEqual(2);

  // 3 columns in landscape (1024), 2 in portrait; landscape shows >= 3 primary buttons
  const landscape = page.viewportSize()!.width >= 1024;
  const cols = await page
    .getByTestId('order-card')
    .evaluateAll((els) => new Set(els.map((e) => (e as HTMLElement).offsetLeft)).size);
  expect(cols).toBe(landscape ? 3 : 2);
  if (landscape) {
    const fullyVisible = await page
      .getByTestId('advance')
      .evaluateAll(
        (els) => els.filter((e) => e.getBoundingClientRect().bottom <= window.innerHeight).length
      );
    expect(fullyVisible).toBeGreaterThanOrEqual(3);
  }
});

test('QC2-9 Menu: pausing asks first; sold out / back in stock can be undone', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Menu' }).click();
  const sw = page.getByTestId('pause-switch');
  const panel = page.getByTestId('pause-panel');
  await sw.click();
  const dialog = page.getByRole('dialog', { name: 'Pause online orders?' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep taking orders' }).click();
  await expect(dialog).toBeHidden();
  await expect(panel).toHaveAttribute('data-paused', 'false');
  expect((await readDb(page)).settings.onlinePaused).toBe(false);
  await page.waitForTimeout(700);
  await sw.click();
  await dialog.getByRole('button', { name: 'Pause online orders' }).click();
  await expect(panel).toHaveAttribute('data-paused', 'true');
  expect((await readDb(page)).settings.onlinePaused).toBe(true);
  // turning it back on needs no confirmation
  await page.waitForTimeout(700);
  await sw.click();
  await expect(dialog).toBeHidden();
  await expect(panel).toHaveAttribute('data-paused', 'false');

  const latte = page.getByTestId('soldout-latte');
  const toast = page.getByTestId('toast');
  await latte.click();
  await expect(latte).toHaveText('Sold out');
  await expect(toast).toContainText('Latte marked sold out');
  await page.waitForTimeout(700);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(latte).toHaveText('Available');
  expect((await readDb(page)).items.find((i) => i.id === 'latte')!.sold_out).toBe(false);
  await page.waitForTimeout(700);
  const almond = page.getByTestId('soldout-almond'); // sold out in the seed
  await almond.click();
  await expect(toast).toContainText('Almond Croissant back in stock');
  await page.waitForTimeout(700);
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(almond).toHaveText('Sold out');
});

test('QC2-12 card age is never cut off or overlapping; "Not now" is remembered for the business day', async ({
  page
}) => {
  await signIn(page);
  await simulate(page, 3);
  // measure the cards at rest: new orders grow the "To make" strip, and the cards glide
  // down to their new places (animate:flip) for a moment
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)
  );
  for (const c of await page.getByTestId('order-card').all()) {
    const no = await c.getAttribute('data-order-no');
    const [n, a] = await Promise.all([
      c.locator('.ono').boundingBox(),
      c.getByTestId('card-age').boundingBox()
    ]);
    // QC6: beside the number, or (narrow card) whole on the line below it; never cut
    const mid = a!.y + a!.height / 2;
    expect(mid, `${no} age not above the number`).toBeGreaterThan(n!.y);
    if (mid >= n!.y + n!.height)
      expect(a!.y, `${no} age below`).toBeGreaterThanOrEqual(n!.y + n!.height - 1);
    expect(a!.height, `${no} age is one line`).toBeLessThan(30);
    const cut = await c
      .getByTestId('card-age')
      .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
    expect(cut, `${no} age cut off`).toBe(false);
  }

  const prompt = page.getByRole('dialog', { name: 'Start your shift' });
  await page.reload();
  await expect(page.getByTestId('conn-state')).toHaveAttribute('data-state', 'live');
  await page.waitForTimeout(500);
  await expect(prompt).toBeHidden();
  await expect(page.getByTestId('start-shift')).toBeVisible(); // still one tap away
  // a dismissal from an earlier business day does not count
  await page.evaluate(() => {
    for (const k of Object.keys(localStorage))
      if (k.startsWith('kopi-staff-shift-dismissed')) localStorage.setItem(k, '2000-01-01');
  });
  await page.reload();
  await expect(prompt).toBeVisible();
});
