/**
 * Weekend batch (owner iPad, DEMO build): W1 the "Popular" star in the Menu tab ·
 * W9 board cards glide to their new place · W10 Undo slides the card back ·
 * W11 sliding highlight under the active tab · W12 swipe down closes the cash sheet.
 * Seed (today): A010 Hafiz, A011 Walk-in, A012 Siti received · A008, A009 preparing.
 */
import type { Page } from '@playwright/test';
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
      const no = this.querySelector?.('[data-order-no]')?.getAttribute('data-order-no');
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
  await expect(star('mocha')).toHaveAccessibleName('Mocha: show in Popular');
  await expect(page.getByTestId('popular-hint')).toContainText('5 in Popular');
  const box = (await star('mocha').boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);

  await star('mocha').click();
  await expect(star('mocha')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('toast')).toContainText('Mocha added to Popular');
  await expect(page.getByTestId('popular-hint')).toContainText('6 in Popular');

  await star('latte').click();
  await expect(page.getByTestId('toast')).toContainText('Latte removed from Popular');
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
