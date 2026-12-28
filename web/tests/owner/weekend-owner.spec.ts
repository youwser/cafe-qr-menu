/**
 * Weekend batch (owner iPad, DEMO build): W1 the "Popular" star in the Menu tab ·
 * W9 board cards glide to their new place · W10 Undo slides the card back ·
 * W11 sliding highlight under the active tab · W12 swipe down closes the cash sheet.
 * Seed (today): A010 Hafiz, A011 Walk-in, A012 Siti received · A008, A009 preparing.
 */
import type { Page } from '@playwright/test';
import { touchDrag } from '../flows/helpers.ts';
import { card, DEMO_URL, expect, signIn, test } from './helpers.ts';

/** Records every Web Animation that moves something (Svelte's 0 ms ones are left out). */
type Anim = { slot: string; cls: string; frames: string; duration: number };
async function recordAnimations(page: Page) {
  await page.addInitScript(() => {
    const rec: unknown[] = [];
    (window as unknown as { __anims: unknown[] }).__anims = rec;
    const orig = Element.prototype.animate;
    Element.prototype.animate = function (frames, opts) {
      const o = typeof opts === 'number' ? { duration: opts } : (opts ?? {});
      // a held place carries the number as data-held
      const no =
        this.querySelector?.('[data-order-no]')?.getAttribute('data-order-no') ??
        this.querySelector?.('[data-held]')?.getAttribute('data-held');
      rec.push({
        slot: no ?? '',
        cls: typeof this.className === 'string' ? this.className : '',
        frames: JSON.stringify(frames),
        duration: Number(o.duration ?? 0)
      });
      return orig.call(this, frames, opts);
    };
  });
}
const anims = async (page: Page) =>
  (
    (await page.evaluate(() => (window as unknown as { __anims: unknown[] }).__anims)) as Anim[]
  ).filter((a) => a.duration > 0 && a.frames !== '[]');
const clear = (page: Page) =>
  page.evaluate(() => ((window as unknown as { __anims: unknown[] }).__anims.length = 0));
/** First translateX of an animation's keyframes (px), or null. */
const startX = (a: Anim) => {
  const m = /translateX\((-?[\d.]+)px\)/.exec(a.frames);
  return m ? Number(m[1]) : null;
};

test('W1 the owner stars an item for the customer "Popular" row (with Undo)', async ({ page }) => {
  await signIn(page, { path: '/staff/menu' });
  const star = (id: string) => page.getByTestId(`featured-${id}`);
  await expect(star('latte')).toHaveAttribute('aria-pressed', 'true');
  await expect(star('mocha')).toHaveAttribute('aria-pressed', 'false');
  await expect(star('mocha')).toHaveAccessibleName('Mocha: show in Recommended');
  await expect(page.getByTestId('popular-hint')).toContainText('5 in Recommended');
  const box = (await star('mocha').boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);

  await star('mocha').click();
  await expect(star('mocha')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('toast')).toContainText('Mocha added to Recommended');
  await expect(page.getByTestId('popular-hint')).toContainText('6 in Recommended');

  await star('latte').click();
  await expect(page.getByTestId('toast')).toContainText('Latte removed from Recommended');
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click();
  await expect(star('latte')).toHaveAttribute('aria-pressed', 'true');

  // the customer menu (same demo data) follows
  await page.goto(`${DEMO_URL}/`);
  await expect(page.getByTestId('popular-item')).toHaveCount(6);
  const ids = await page
    .getByTestId('popular')
    .getByTestId('popular-item')
    .evaluateAll((els) => els.map((e) => e.getAttribute('data-popular-id')));
  expect(ids).toEqual(['americano', 'latte', 'mocha', 'kopio', 'tehtarik', 'croissant']);
});

test('W9 board cards glide to their new places; W10 Undo slides the card back', async ({
  page,
  browserName
}) => {
  test.skip(browserName !== 'chromium', 'records Web Animations through an init script');
  await recordAnimations(page);
  await signIn(page);
  await expect(card(page, 'A010')).toBeVisible();
  await page.waitForTimeout(700); // tap guard after the shift prompt
  await clear(page);

  // A010 moves on: its place is held (review H1) until she touches something else; then
  // it slides out to the right, A011 and A012 glide into its place
  await card(page, 'A010').getByTestId('advance').click();
  await expect(card(page, 'A010')).toHaveCount(0);
  await page.waitForTimeout(700);
  await clear(page);
  await page.getByRole('heading', { name: 'Orders', level: 1 }).click();
  await expect(page.locator('[data-held]')).toHaveCount(0);
  let a = await anims(page);
  const out = a.find((x) => x.slot === 'A010');
  expect(out, 'A010 leaves').toBeTruthy();
  expect(out!.duration).toBe(190);
  expect(out!.frames).toContain('"pointerEvents":"none"');
  const glides = a.filter(
    (x) => (x.slot === 'A011' || x.slot === 'A012') && x.cls.includes('cardslot')
  );
  expect(glides.length, 'flip on the cards that moved').toBeGreaterThanOrEqual(2);
  for (const g of glides) expect(g.duration).toBe(240);
  const lastOut = a.filter((x) => x.slot === 'A010').at(-1)!;
  const xs = [...lastOut.frames.matchAll(/translateX\((-?[\d.]+)px\)/g)].map((m) => Number(m[1]));
  expect(Math.max(...xs)).toBeGreaterThan(40); // towards Preparing (right)

  // toast Undo: A010 comes back from the right, into its old (first) place
  await page.waitForTimeout(700);
  await clear(page);
  await page.getByTestId('toast').getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'A010')).toBeVisible();
  a = await anims(page);
  const back = a.find((x) => x.slot === 'A010' && x.cls.includes('cardslot') && startX(x) !== null);
  expect(back, 'A010 slides back in').toBeTruthy();
  expect(startX(back!)).toBeGreaterThan(40);
  expect(back!.duration).toBe(240);
  const first = await page.locator('.cardslot').first().getAttribute('data-slot');
  const firstNo = await page
    .locator('.cardslot')
    .first()
    .locator('[data-order-no]')
    .getAttribute('data-order-no');
  expect(first).toBeTruthy();
  expect(firstNo).toBe('A010');

  // switching tabs is instant: nothing slides
  await page.waitForTimeout(700);
  await clear(page);
  await page.getByTestId('tab-preparing').click();
  await expect(card(page, 'A008')).toBeVisible();
  expect((await anims(page)).filter((x) => x.cls.includes('cardslot'))).toEqual([]);
});

test("W10 the card's own Undo slides it back towards the previous tab", async ({
  page,
  browserName
}) => {
  test.skip(browserName !== 'chromium', 'records Web Animations through an init script');
  await recordAnimations(page);
  await signIn(page);
  await page.waitForTimeout(700);
  await card(page, 'A012').getByTestId('advance').click();
  await page.getByTestId('tab-preparing').click();
  await expect(card(page, 'A012')).toBeVisible();
  await page.waitForTimeout(700);
  await clear(page);
  await card(page, 'A012').getByRole('button', { name: /Undo/ }).click();
  await expect(card(page, 'A012')).toHaveCount(0);
  await page.waitForTimeout(700);
  await page.getByRole('heading', { name: 'Orders', level: 1 }).click(); // let the place go
  await expect(page.locator('[data-held]')).toHaveCount(0);
  const out = (await anims(page)).filter((x) => x.slot === 'A012');
  expect(out.length).toBeGreaterThan(0);
  const xs = out.flatMap((x) =>
    [...x.frames.matchAll(/translateX\((-?[\d.]+)px\)/g)].map((m) => Number(m[1]))
  );
  expect(Math.min(...xs)).toBeLessThan(-40); // towards New (left)
});

test('W11 a highlight slides under the active board tab (240 ms ease-out)', async ({ page }) => {
  await signIn(page);
  const thumb = page.getByTestId('tab-thumb');
  await expect(thumb).toBeVisible();
  const placed = async (tab: string) => {
    const b = page.getByTestId(`tab-${tab}`);
    const off = await b.evaluate((e) => [
      (e as HTMLElement).offsetLeft,
      (e as HTMLElement).offsetWidth
    ]);
    return thumb.evaluate((e, [x, w]) => {
      const m = new DOMMatrix(getComputedStyle(e).transform);
      return Math.abs(m.m41 - x!) < 1 && Math.abs(e.getBoundingClientRect().width - w!) < 1;
    }, off);
  };
  await expect.poll(() => placed('new')).toBe(true);
  expect(await thumb.evaluate((e) => getComputedStyle(e).transitionDuration)).toBe('0.24s, 0.24s');
  expect(await thumb.evaluate((e) => getComputedStyle(e).transitionTimingFunction)).toContain(
    'ease-out'
  );
  await page.getByTestId('tab-ready').click();
  await expect(page.getByTestId('tab-ready')).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => placed('ready')).toBe(true);
  // the selected tab's own background steps aside for the thumb
  await expect(page.getByTestId('tab-ready')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
});

test('W11 reduced motion: the board highlight jumps, no glide', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  const thumb = page.getByTestId('tab-thumb');
  await expect(thumb).toBeVisible();
  expect(await thumb.evaluate((e) => getComputedStyle(e).transitionDuration)).toBe('0s');
});

test('W12 swipe down closes the cash order sheet; inner scrolling still works', async ({
  page,
  browserName
}) => {
  test.skip(browserName !== 'chromium', 'touch drags go through the Chrome DevTools Protocol');
  await signIn(page);
  await page.waitForTimeout(700);
  const sheet = page.getByTestId('cash-sheet');
  const open = async () => {
    await page.getByTestId('new-cash-order').click();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('cash-grab')).toBeVisible();
    await page.waitForTimeout(300);
  };
  const isOpen = () => sheet.evaluate((d) => (d as HTMLDialogElement).open);
  await open();
  const head = (await sheet.locator('.pick__head').boundingBox())!;
  const start = { x: head.x + head.width / 2, y: head.y + head.height / 2 };
  // short and slow: settles back
  await touchDrag(page, start, { dy: 50 }, 700);
  expect(await isOpen()).toBe(true);
  await expect.poll(() => sheet.evaluate((e) => e.style.transform)).toBe('');
  // scrolled tiles: a downward drag scrolls them, the sheet stays
  const tiles = sheet.locator('.tiles');
  const tb = (await tiles.boundingBox())!;
  const scrollable = await tiles.evaluate((e) => e.scrollHeight > e.clientHeight + 40);
  if (scrollable) {
    await tiles.evaluate((e) => (e.scrollTop = 200));
    await touchDrag(page, { x: tb.x + tb.width / 2, y: tb.y + 60 }, { dy: 150 }, 400);
    expect(await isOpen()).toBe(true);
    expect(await tiles.evaluate((e) => e.scrollTop)).toBeLessThan(200);
  }
  // long drag from the header: closes; the board takes taps at once
  await touchDrag(page, start, { dy: 320 }, 450);
  await expect.poll(isOpen).toBe(false);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.getByTestId('tab-preparing').click();
  await expect(page.getByTestId('tab-preparing')).toHaveAttribute('aria-selected', 'true');
  // Back still closes it too
  await open();
  await sheet.getByRole('button', { name: 'Back' }).click();
  await expect.poll(isOpen).toBe(false);
});

test('W7 the staff toast fades out in 150 ms and takes no taps while it goes', async ({
  page,
  browserName
}) => {
  test.skip(browserName !== 'chromium', 'records Web Animations through an init script');
  await recordAnimations(page);
  await signIn(page);
  await page.waitForTimeout(700);
  await card(page, 'A010').getByTestId('advance').click();
  const toast = page.getByTestId('toast');
  await expect(toast).toContainText('#A010 moved to Preparing');
  await clear(page);
  await toast.getByRole('button', { name: 'Close' }).click();
  await expect(toast).toHaveCount(0);
  const out = (await anims(page)).filter((x) => x.cls.includes('toast'));
  expect(out).toHaveLength(1);
  expect(out[0]!.duration).toBe(150);
  expect(out[0]!.frames).toContain('"pointerEvents":"none"');
  // shown again at once: the same toast, fully working (Undo)
  await card(page, 'A011').getByTestId('advance').click();
  await expect(toast).toContainText('#A011 moved to Preparing');
  await toast.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, 'A011')).toBeVisible();
});
