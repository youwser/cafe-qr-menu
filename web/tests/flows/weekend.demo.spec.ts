/**
 * Weekend batch A (customer side, DEMO build):
 *   W1 Popular row (menu_items.featured) · W2 one-tap Add / Customise · W3 skeleton menu ·
 *   W4 cached menu (stale-while-revalidate) · W5 add / ready feedback · W6 slide direction ·
 *   W7 shorter exits · W8 swipe down to close the item sheet.
 * Seed: Kopi-O, Latte, Americano, Teh Tarik and Butter Croissant are featured.
 */
import { expect, test, type Page } from '@playwright/test';
import { editDb, item, openMenu, resume, touchDrag } from './helpers.ts';

/** Records every Web Animation started (element.animate, Svelte transitions, flip). */
type Anim = { id: string; cls: string; frames: string; duration: number; easing: string };
async function recordAnimations(page: Page) {
  await page.addInitScript(() => {
    const rec: unknown[] = [];
    (window as unknown as { __anims: unknown[] }).__anims = rec;
    const orig = Element.prototype.animate;
    Element.prototype.animate = function (frames, opts) {
      const o = typeof opts === 'number' ? { duration: opts } : (opts ?? {});
      rec.push({
        id: this.getAttribute('data-testid') ?? '',
        cls: typeof this.className === 'string' ? this.className : '',
        frames: JSON.stringify(frames),
        duration: Number(o.duration ?? 0),
        easing: String(o.easing ?? 'linear')
      });
      return orig.call(this, frames, opts);
    };
  });
}
/** Animations that move something (Svelte also starts empty 0 ms ones for timing). */
const anims = async (page: Page) =>
  (
    (await page.evaluate(() => (window as unknown as { __anims: unknown[] }).__anims)) as Anim[]
  ).filter((a) => a.duration > 0 && a.frames !== '[]');
/** No keyframe scales below 1 or past the peak and back (no bounce). */
const scales = (a: Anim) => [...a.frames.matchAll(/scale\(([\d.]+)\)/g)].map((m) => Number(m[1]));

const popular = (page: import('@playwright/test').Page) => page.getByTestId('popular');
const pcard = (page: import('@playwright/test').Page, id: string) =>
  popular(page).locator(`[data-popular-id="${id}"]`);

test.describe('W1 Popular row', () => {
  test('shows the five featured items, in menu order, above the category tabs', async ({
    page
  }) => {
    await openMenu(page);
    await expect(popular(page)).toBeVisible();
    await expect(popular(page).getByRole('heading', { name: 'Recommended' })).toBeVisible();
    const ids = await popular(page)
      .getByTestId('popular-item')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-popular-id')));
    expect(ids).toEqual(['americano', 'latte', 'kopio', 'tehtarik', 'croissant']);
    const rowBottom = (await popular(page).boundingBox())!;
    const tabsTop = (await page.getByTestId('cat-tabs').boundingBox())!;
    expect(rowBottom.y + rowBottom.height).toBeLessThanOrEqual(tabsTop.y + 1);
    await expect(pcard(page, 'latte')).toContainText('Latte');
    await expect(pcard(page, 'latte')).toContainText('RM 12.00');
  });

  test('tapping a card opens that item', async ({ page }) => {
    await openMenu(page);
    await pcard(page, 'kopio')
      .getByRole('button', { name: /Kopi-O/ })
      .first()
      .click();
    await expect(page.getByTestId('item-sheet')).toBeVisible();
    await expect(page.locator('#item-sheet-title')).toHaveText('Kopi-O');
  });

  test('is hidden when nothing is featured, leaves sold-out items out, steps aside while searching', async ({
    page
  }) => {
    await openMenu(page);
    await editDb(page, `db.items.find((i) => i.id === 'latte').sold_out = true;`);
    await page.reload();
    await expect(item(page, 'latte')).toBeVisible();
    await expect(pcard(page, 'latte')).toHaveCount(0);
    await expect(pcard(page, 'kopio')).toBeVisible();

    await page.getByRole('searchbox').fill('kopi');
    await expect(popular(page)).toHaveCount(0);
    await page.getByRole('searchbox').fill('');
    await expect(popular(page)).toBeVisible();

    await editDb(page, `for (const i of db.items) i.featured = false;`);
    await page.reload();
    await expect(item(page, 'latte')).toBeVisible();
    await expect(popular(page)).toHaveCount(0);
  });
});

test.describe('W2 one-tap Add and Customise on Popular items', () => {
  test('Add puts the item in the order with its default options, in one tap', async ({ page }) => {
    await openMenu(page);
    const add = pcard(page, 'latte').getByTestId('popular-add');
    await expect(add).toHaveAccessibleName('Add Latte');
    await add.click();
    await expect(page.getByTestId('toast')).toContainText('Added Latte');
    await expect(page.getByTestId('cart-bar-count')).toHaveText('1');
    await expect(page.getByTestId('cart-bar-total')).toHaveText('RM 12.00');
    await expect(page.getByTestId('item-sheet')).toBeHidden();
    // no-options item too
    await pcard(page, 'croissant').getByTestId('popular-add').click();
    await expect(page.getByTestId('cart-bar-count')).toHaveText('2');
    await page.getByTestId('cart-bar').click();
    const latte = page.getByTestId('cart-line').filter({ hasText: 'Latte' });
    await expect(latte).toContainText('Hot');
    await expect(latte).toContainText('RM 12.00');
    await expect(
      page.getByTestId('cart-line').filter({ hasText: 'Butter Croissant' })
    ).toBeVisible();
  });

  test('Customise opens the item page with the defaults picked; no Customise without options', async ({
    page
  }) => {
    await openMenu(page);
    const cust = pcard(page, 'americano').getByTestId('popular-customise');
    await expect(cust).toHaveAccessibleName('Customise Americano');
    await cust.click();
    const sheet = page.getByTestId('item-sheet');
    await expect(sheet).toBeVisible();
    await expect(page.locator('#item-sheet-title')).toHaveText('Americano');
    await expect(sheet.locator('input[name=temp][value=hot]')).toBeChecked();
    await expect(sheet.locator('input[name=size][value=regular]')).toBeChecked();
    await expect(sheet.locator('input[name=sugar][value="100"]')).toBeChecked();
    await sheet.locator('label:has(input[value=iced])').click();
    await sheet.getByTestId('item-add').click();
    await expect(page.getByTestId('toast')).toContainText('Americano');
    await expect(page.getByTestId('cart-bar-total')).toHaveText('RM 10.00');
    await expect(pcard(page, 'croissant').getByTestId('popular-customise')).toHaveCount(0);
    for (const b of await popular(page).getByRole('button').all()) {
      const box = (await b.boundingBox())!;
      expect(Math.min(box.width, box.height), await b.innerText()).toBeGreaterThanOrEqual(44);
    }
  });

  test('while online ordering is paused the cards can be opened, not added', async ({ page }) => {
    await openMenu(page);
    await editDb(page, `db.settings.onlinePaused = true;`);
    await page.reload();
    await expect(page.getByTestId('paused-banner')).toBeVisible();
    await expect(pcard(page, 'latte')).toBeVisible();
    await expect(popular(page).getByTestId('popular-add')).toHaveCount(0);
    await expect(popular(page).getByTestId('popular-customise')).toHaveCount(0);
    await pcard(page, 'latte').getByRole('button', { name: /Latte/ }).click();
    await expect(page.getByTestId('sheet-paused')).toBeVisible();
  });
});

test.describe('W5 add and ready feedback', () => {
  test('the cart bar count pulses (≤ 300 ms, ease-out, no bounce) on every add', async ({
    page
  }) => {
    await recordAnimations(page);
    await openMenu(page);
    await pcard(page, 'croissant').getByTestId('popular-add').click();
    await expect(page.getByTestId('cart-bar-count')).toHaveText('1');
    await pcard(page, 'latte').getByTestId('popular-add').click();
    await expect(page.getByTestId('cart-bar-count')).toHaveText('2');
    const pulses = (await anims(page)).filter((a) => a.id === 'cart-bar-count');
    expect(pulses).toHaveLength(2);
    for (const a of pulses) {
      expect(a.duration).toBeGreaterThanOrEqual(150);
      expect(a.duration).toBeLessThanOrEqual(300);
      expect(a.easing).toBe('ease-out');
      expect(Math.min(...scales(a))).toBe(1);
    }
    // nothing else on the bar bounces any more
    expect((await anims(page)).filter((a) => a.id === 'cart-bar')).toEqual([]);
  });

  test('Popular Add crossfades "+ Add" to "✓ Added" (≤ 200 ms, soft blur), then back', async ({
    page
  }) => {
    await openMenu(page);
    const add = pcard(page, 'tehtarik').getByTestId('popular-add');
    const ok = add.locator('.lay--ok');
    const plus = add.locator('.lay--add');
    const box0 = (await add.boundingBox())!;
    // tap and read the styles in the same frame (the label reverts after 1.4 s)
    const st = await add.evaluate(async (el) => {
      (el as HTMLElement).click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const dur = (sel: string) =>
        Math.max(
          ...getComputedStyle(el.querySelector(sel)!)
            .transitionDuration.split(',')
            .map((x) => Number.parseFloat(x))
        );
      return { state: el.getAttribute('data-state'), in: dur('.lay--ok'), out: dur('.lay--add') };
    });
    expect(st).toEqual({ state: 'added', in: 0.18, out: 0.15 }); // ≤ 200 ms in, shorter out
    expect(await ok.evaluate((e) => getComputedStyle(e).transitionProperty)).toContain('filter');
    await expect(ok).toHaveCSS('opacity', '1');
    await expect(plus).toHaveCSS('opacity', '0');
    await expect(plus).toHaveCSS('filter', 'blur(2px)');
    await expect(ok).toContainText('Added');
    const box1 = (await add.boundingBox())!;
    expect(box1.width).toBeCloseTo(box0.width, 0); // no size change
    // still tappable while it says Added
    await add.click();
    await expect(page.getByTestId('cart-bar-count')).toHaveText('2');
    await expect(add).toHaveAttribute('data-state', 'idle', { timeout: 4000 });
    await expect(plus).toHaveCSS('opacity', '1');
    await expect(add).toHaveAccessibleName('Add Teh Tarik');
  });

  test('the order pill pulses once when the order turns Ready', async ({ page }) => {
    await recordAnimations(page);
    await openMenu(page);
    await item(page, 'croissant').getByTestId('quick-add').click();
    await page.getByTestId('cart-bar').click();
    await page.getByTestId('pickup-name').fill('Farah');
    await page.getByTestId('pay').click();
    await page.getByTestId('mock-pay').click();
    await expect(page.getByTestId('order-no')).toBeVisible();
    await page.getByTestId('demo-advance').click(); // preparing
    await page.goto('/');
    const pill = page.getByTestId('order-pill');
    await expect(pill).toHaveAttribute('data-status', 'preparing');
    expect((await anims(page)).filter((a) => a.id === 'order-pill')).toEqual([]);
    await editDb(
      page,
      `for (const o of db.orders) if (o.pickup_name === 'Farah') o.status = 'ready';`
    );
    await resume(page);
    await expect(pill).toHaveAttribute('data-status', 'ready');
    const p = (await anims(page)).filter((a) => a.id === 'order-pill');
    expect(p).toHaveLength(1);
    expect(p[0]!.duration).toBeLessThanOrEqual(300);
    expect(p[0]!.easing).toBe('ease-out');
    expect(Math.min(...scales(p[0]!))).toBe(1);
  });

  test('reduced motion: no pulses, no crossfade; the count and the label still change at once', async ({
    page
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await recordAnimations(page);
    await openMenu(page);
    const add = pcard(page, 'latte').getByTestId('popular-add');
    await add.click();
    await expect(page.getByTestId('cart-bar-count')).toHaveText('1');
    await expect(add).toHaveAttribute('data-state', 'added');
    expect(
      Number.parseFloat(
        await add.locator('.lay--ok').evaluate((e) => getComputedStyle(e).transitionDuration)
      )
    ).toBeLessThan(0.001);
    await expect(add.locator('.lay--ok')).toHaveCSS('opacity', '1');
    expect(await anims(page)).toEqual([]);
  });
});

test.describe('W6 slide direction', () => {
  const slides = async (page: Page) =>
    (await anims(page)).filter((a) => a.cls.includes('cust') && a.frames.includes('translateX'));

  test('menu → cart → status slides forward, Back slides back; no View Transition', async ({
    page
  }) => {
    await recordAnimations(page);
    await page.addInitScript(() => {
      const d = document as unknown as { startViewTransition?: unknown; __vt?: number };
      d.__vt = 0;
      if (d.startViewTransition) d.startViewTransition = () => (d.__vt = (d.__vt ?? 0) + 1);
    });
    await openMenu(page);
    expect(await slides(page)).toEqual([]); // first load: no slide
    await item(page, 'croissant').getByTestId('quick-add').click();
    await page.getByTestId('cart-bar').click();
    await expect(page).toHaveURL(/\/cart$/);
    await expect(page.locator('main.cust')).toHaveAttribute('data-slide', 'forward');
    let s = await slides(page);
    expect(s).toHaveLength(1);
    expect(s[0]!.frames).toContain('translateX(24px)');
    expect(s[0]!.duration).toBeGreaterThanOrEqual(150);
    expect(s[0]!.duration).toBeLessThanOrEqual(300);
    expect(s[0]!.easing).toBe('ease-out');

    await page.goBack();
    await expect(item(page, 'latte')).toBeVisible();
    await expect(page.locator('main.cust')).toHaveAttribute('data-slide', 'back');
    s = await slides(page);
    expect(s.at(-1)!.frames).toContain('translateX(-24px)');

    await page.getByTestId('cart-bar').click();
    await page.getByTestId('pickup-name').fill('Mei');
    await page.getByTestId('pay').click();
    await page.getByTestId('mock-pay').click();
    await expect(page.getByTestId('order-no')).toBeVisible();
    await expect(page.locator('main.cust')).toHaveAttribute('data-slide', 'forward');
    expect(await page.evaluate(() => (document as unknown as { __vt: number }).__vt)).toBe(0);
  });

  test('taps work while the page slides in', async ({ page }) => {
    // stretch the slide 10× (test only) so the taps surely land while it moves
    await page.addInitScript(() => {
      const orig = Element.prototype.animate;
      Element.prototype.animate = function (frames, opts) {
        const slow =
          this.matches('main.cust') && typeof opts === 'object' && opts?.duration
            ? { ...opts, duration: Number(opts.duration) * 10 }
            : opts;
        return orig.call(this, frames, slow);
      };
    });
    await openMenu(page);
    await item(page, 'croissant').getByTestId('quick-add').click();
    await page.getByTestId('cart-bar').click();
    await expect(page.locator('main.cust')).toHaveAttribute('data-slide', 'forward');
    const running = () =>
      page.evaluate(() =>
        document
          .querySelector('main.cust')!
          .getAnimations()
          .some((a) => a.playState === 'running')
      );
    expect(await running()).toBe(true);
    // a real tap at the field's spot (Playwright's click() would wait for it to stop)
    const b = (await page.getByTestId('pickup-name').boundingBox())!;
    await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    await page.keyboard.type('Ali');
    await expect(page.getByTestId('pickup-name')).toHaveValue('Ali');
    expect(await running()).toBe(true); // all of that happened while it was moving
  });

  test('reduced motion: no slide', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await recordAnimations(page);
    await openMenu(page);
    await item(page, 'croissant').getByTestId('quick-add').click();
    await page.getByTestId('cart-bar').click();
    await expect(page).toHaveURL(/\/cart$/);
    await page.goBack();
    await expect(item(page, 'latte')).toBeVisible();
    expect(await slides(page)).toEqual([]);
  });
});

test.describe('W7 shorter exits for sheets and toasts', () => {
  test('item sheet: 240 ms ease-out rise, 190 ms exit that never holds the page', async ({
    page
  }) => {
    await recordAnimations(page);
    await openMenu(page);
    await item(page, 'latte').locator('.item__main').click();
    const body = page.getByTestId('item-sheet').locator('.sheet__body');
    await expect(body).toBeVisible();
    expect(await body.evaluate((e) => getComputedStyle(e).animationDuration)).toBe('0.24s');
    expect(await body.evaluate((e) => getComputedStyle(e).animationTimingFunction)).toBe(
      'ease-out'
    );
    await page.getByTestId('item-sheet').getByRole('button', { name: 'Close' }).click();
    // the dialog is closed at once; a still copy fades out on top, taking no taps
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.getByTestId('item-sheet')).toBeHidden();
    const exit = (await anims(page)).find(
      (a) => a.cls.includes('sheet') && a.frames.includes('opacity')
    );
    expect(exit, 'exit animation').toBeTruthy();
    expect(exit!.duration).toBe(190); // 20 % under the 240 ms entrance
    expect(exit!.easing).toBe('ease-out');
    await item(page, 'croissant').getByTestId('quick-add').click();
    await expect(page.getByTestId('cart-bar-count')).toHaveText('1');
    await expect(page.locator('[data-ghost]')).toHaveCount(0);
  });

  test('toast: 190 ms in, 150 ms fade out; only one toast at a time', async ({ page }) => {
    await recordAnimations(page);
    await openMenu(page);
    // the first add shows the toast floating, then on the cart bar that slides in: it
    // moves there without a fade, so there is never a second toast on screen
    await page.evaluate(() => {
      const w = window as unknown as { __maxToasts: number };
      w.__maxToasts = 0;
      const tick = () => {
        w.__maxToasts = Math.max(
          w.__maxToasts,
          document.querySelectorAll('[data-testid="toast"]').length
        );
        requestAnimationFrame(tick);
      };
      tick();
    });
    await item(page, 'croissant').getByTestId('quick-add').click();
    const toast = page.getByTestId('toast');
    await expect(toast).toBeVisible();
    await page.waitForTimeout(400);
    expect(
      await page.evaluate(() => (window as unknown as { __maxToasts: number }).__maxToasts)
    ).toBe(1);
    expect(
      await toast.locator('.dtoast__t').evaluate((e) => getComputedStyle(e).animationDuration)
    ).toBe('0.19s');
    await item(page, 'croissant').getByTestId('quick-add').click();
    await expect(toast).toHaveCount(1);
    await expect(toast).toHaveCount(0, { timeout: 8000 });
    const out = (await anims(page)).filter((a) => a.cls.includes('dtoast'));
    expect(out).toHaveLength(1);
    expect(out[0]!.duration).toBe(150);
  });

  test('reduced motion: sheets and toasts just go', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await recordAnimations(page);
    await openMenu(page);
    await item(page, 'latte').locator('.item__main').click();
    await page.getByTestId('item-sheet').getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page.locator('[data-ghost]')).toHaveCount(0);
    await item(page, 'croissant').getByTestId('quick-add').click();
    await expect(page.getByTestId('toast')).toHaveCount(0, { timeout: 8000 });
    expect(await anims(page)).toEqual([]);
  });
});

test.describe('W8 swipe down to close the item sheet', () => {
  async function openLatte(page: Page) {
    await openMenu(page);
    await item(page, 'latte').locator('.item__main').click();
    const sheet = page.getByTestId('item-sheet');
    await expect(sheet).toBeVisible();
    await expect(sheet.getByTestId('sheet-grab')).toBeVisible();
    await page.waitForTimeout(300); // entrance done
    const hero = (await sheet.locator('.sheet__hero').boundingBox())!;
    return { sheet, start: { x: hero.x + hero.width / 2, y: hero.y + 60 } };
  }

  test('a long drag closes it (Back is not needed afterwards); the × is still there', async ({
    page
  }) => {
    const { sheet, start } = await openLatte(page);
    await expect(sheet.getByRole('button', { name: 'Close' })).toBeVisible();
    await touchDrag(page, start, { dy: 260 }, 500);
    await expect(sheet).toBeHidden();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await expect(item(page, 'latte')).toBeVisible();
  });

  test('a short slow drag settles back; a short quick flick closes', async ({ page }) => {
    const { sheet, start } = await openLatte(page);
    await touchDrag(page, start, { dy: 50 }, 700);
    await expect(sheet).toBeVisible();
    await expect.poll(() => sheet.evaluate((e) => e.style.transform)).toBe('');
    // CDP touch steps arrive ~50 ms apart: 2 big steps make a real flick (> 0.5 px/ms)
    await touchDrag(page, start, { dy: 90 }, 20, 2);
    await expect(sheet).toBeHidden();
  });

  test('inner scrolling still works: scrolled down, a downward drag scrolls; an upward drag scrolls too', async ({
    page
  }) => {
    await page.setViewportSize({ width: 360, height: 520 }); // the options need scrolling
    const { sheet } = await openLatte(page);
    const sc = sheet.locator('.sheet__scroll');
    const box = (await sc.boundingBox())!;
    const mid = { x: box.x + box.width / 2, y: box.y + box.height * 0.6 };
    // up: content scrolls, the sheet stays
    await touchDrag(page, mid, { dy: -200 }, 400);
    await expect(sheet).toBeVisible();
    const down = await sc.evaluate((e) => e.scrollTop);
    expect(down).toBeGreaterThan(40);
    // scrolled down, then down again: content scrolls back, the sheet stays
    await touchDrag(page, { x: mid.x, y: box.y + 80 }, { dy: 120 }, 400);
    await expect(sheet).toBeVisible();
    expect(await sc.evaluate((e) => e.scrollTop)).toBeLessThan(down);
    expect(await sheet.evaluate((e) => e.style.transform)).toBe('');
    // sideways over the chips: nothing closes
    await sc.evaluate((e) => (e.scrollTop = 0));
    await touchDrag(page, { x: box.x + 40, y: box.y + 80 }, { dx: 200, dy: 12 }, 300);
    await expect(sheet).toBeVisible();
  });
});

test.describe('W11 sliding highlight under the active category tab', () => {
  test('a roasted-brown bar slides to the active tab (240 ms ease-out), not red', async ({
    page
  }) => {
    await openMenu(page);
    const ind = page.getByTestId('cat-ind');
    await expect(ind).toBeVisible();
    const under = async (id: string) => {
      const tab = page.locator(`[data-cat="${id}"]`);
      const t = (await tab.boundingBox())!;
      const b = (await ind.boundingBox())!;
      return Math.abs(b.x + b.width / 2 - (t.x + t.width / 2)) < 2;
    };
    await expect.poll(() => under('coffee')).toBe(true);
    expect(await ind.evaluate((e) => getComputedStyle(e).transitionDuration)).toBe('0.24s');
    expect(await ind.evaluate((e) => getComputedStyle(e).transitionTimingFunction)).toBe(
      'ease-out'
    );
    await expect(ind).toHaveCSS('background-color', 'rgb(58, 46, 38)'); // --ink, not red
    await page.locator('[data-cat="tea"]').click();
    await expect(page.locator('[data-cat="tea"]')).toHaveAttribute('aria-current', 'true');
    await expect.poll(() => under('tea')).toBe(true);
    // the old red dot is gone
    const dot = await page
      .locator('[data-cat="tea"]')
      .evaluate((e) => getComputedStyle(e, '::after').backgroundColor);
    expect(dot).toBe('rgba(0, 0, 0, 0)');
  });

  test('reduced motion: the bar jumps', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openMenu(page);
    const ind = page.getByTestId('cat-ind');
    await expect(ind).toBeVisible();
    expect(
      Number.parseFloat(await ind.evaluate((e) => getComputedStyle(e).transitionDuration))
    ).toBeLessThan(0.001);
  });
});
