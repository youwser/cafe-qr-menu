/**
 * QC4 (owner iPad, DEMO build):
 *   QC4-1 the cash order sheet only swipes closed from its grab handle or header, and
 *         closing keeps the draft (lines + name) until the order is placed or "Clear".
 *   QC4-7 board glide: in the 3-column grid no card slides diagonally across its
 *         neighbours (a card changing row crossfades), and one tap on a 17-order board
 *         answers within 100 ms at 4x CPU with a capped number of animations.
 * QC4_SHOTS=before|after saves screenshots to /home/claude/review/qc4-fixes/.
 */
import type { Page } from '@playwright/test';
import { touchDrag } from '../flows/helpers.ts';
import { card, DEMO_DB_KEY, expect, signIn, test } from './helpers.ts';

const SHOTS = process.env.QC4_SHOTS;
async function shot(page: Page, name: string, project: string) {
  if (SHOTS)
    await page.screenshot({
      path: `/home/claude/review/qc4-fixes/${SHOTS}-${project}-${name}.png`
    });
}

async function openCash(page: Page) {
  const sheet = page.getByTestId('cash-sheet');
  await page.getByTestId('new-cash-order').click();
  await expect(sheet).toBeVisible();
  await page.waitForTimeout(300); // entrance done
  return sheet;
}
const isOpen = (page: Page) =>
  page.getByTestId('cash-sheet').evaluate((d) => (d as HTMLDialogElement).open);

async function buildTicket(page: Page) {
  const sheet = page.getByTestId('cash-sheet');
  for (const n of ['Kopi-O', 'Croissant']) {
    await sheet.getByTestId('cash-item').filter({ hasText: n }).first().click();
    const add = sheet.getByRole('button', { name: /Add to ticket/ });
    if (await add.isVisible().catch(() => false)) await add.click();
  }
  await expect(sheet.getByTestId('ticket-lines').locator('.tline')).toHaveCount(2);
  await page.getByTestId('cash-name').fill('Uncle Lim');
  return (await page.getByTestId('cash-total').textContent())!;
}

test.describe('QC4-1 cash order sheet keeps a half-built ticket', () => {
  test.beforeEach(({ browserName }) => {
    test.skip(browserName !== 'chromium', 'touch drags go through the Chrome DevTools Protocol');
  });

  test('a 200 px downward drag on the ticket lines or the item tiles does not close it', async ({
    page
  }, info) => {
    await signIn(page);
    await page.waitForTimeout(700);
    const sheet = await openCash(page);
    const total = await buildTicket(page);
    await shot(page, 'cash-ticket', info.project.name);

    const tl = (await sheet.getByTestId('ticket-lines').boundingBox())!;
    await touchDrag(page, { x: tl.x + 50, y: tl.y + 10 }, { dy: 220 }, 450);
    await page.waitForTimeout(400);
    await shot(page, 'cash-after-ticket-drag', info.project.name);
    expect(await isOpen(page)).toBe(true);

    const tile = (await sheet.getByTestId('cash-item').first().boundingBox())!;
    await sheet.locator('.tiles').evaluate((e) => (e.scrollTop = 0));
    await touchDrag(page, { x: tile.x + 40, y: tile.y + 20 }, { dy: 200 }, 450);
    await page.waitForTimeout(400);
    expect(await isOpen(page)).toBe(true);
    await expect.poll(() => sheet.evaluate((e) => e.style.transform)).toBe('');
    await expect(page.getByTestId('cash-total')).toHaveText(total);
    await expect(page.getByTestId('cash-name')).toHaveValue('Uncle Lim');
  });

  test('closing (swipe from the grab handle, or Back) keeps the draft; Clear and placing empty it', async ({
    page
  }, info) => {
    await signIn(page);
    await page.waitForTimeout(700);
    let sheet = await openCash(page);
    const total = await buildTicket(page);

    // swipe down from the grab handle: closes
    const grab = (await sheet.getByTestId('cash-grab').boundingBox())!;
    await touchDrag(
      page,
      { x: grab.x + grab.width / 2, y: grab.y + grab.height / 2 },
      { dy: 320 },
      450
    );
    await expect.poll(() => isOpen(page)).toBe(false);

    // reopening restores the lines and the name
    sheet = await openCash(page);
    await shot(page, 'cash-reopened', info.project.name);
    await expect(sheet.getByTestId('ticket-lines').locator('.tline')).toHaveCount(2);
    await expect(page.getByTestId('cash-total')).toHaveText(total);
    await expect(page.getByTestId('cash-name')).toHaveValue('Uncle Lim');

    // Back keeps it too
    await sheet.getByRole('button', { name: 'Back' }).click();
    await expect.poll(() => isOpen(page)).toBe(false);
    sheet = await openCash(page);
    await expect(page.getByTestId('cash-name')).toHaveValue('Uncle Lim');

    // Clear empties the ticket and the name
    await sheet.getByTestId('cash-clear').click();
    await expect(sheet.getByTestId('ticket-lines').locator('.tline')).toHaveCount(0);
    await expect(page.getByTestId('cash-name')).toHaveValue('');
    await expect(sheet.getByTestId('cash-clear')).toHaveCount(0);

    // placing an order empties the draft for the next one
    await buildTicket(page);
    await page.getByTestId('cash-create').click();
    await expect.poll(() => isOpen(page)).toBe(false);
    sheet = await openCash(page);
    await expect(sheet.getByTestId('ticket-lines').locator('.tline')).toHaveCount(0);
    await expect(page.getByTestId('cash-name')).toHaveValue('');
  });

  test('the draft survives a visit to another staff page', async ({ page }) => {
    await signIn(page);
    await page.waitForTimeout(700);
    let sheet = await openCash(page);
    await buildTicket(page);
    await sheet.getByRole('button', { name: 'Back' }).click();
    await expect.poll(() => isOpen(page)).toBe(false);
    await page.getByRole('link', { name: 'Menu' }).first().click();
    await expect(page).toHaveURL(/\/staff\/menu/);
    await page.getByRole('link', { name: 'Orders' }).first().click();
    await expect(page).toHaveURL(/\/staff$/);
    sheet = await openCash(page);
    await expect(sheet.getByTestId('ticket-lines').locator('.tline')).toHaveCount(2);
    await expect(page.getByTestId('cash-name')).toHaveValue('Uncle Lim');
  });
});

test.describe('QC4-7 board glide on a busy 3-column board', () => {
  test.beforeEach(({ browserName }, info) => {
    test.skip(browserName !== 'chromium', 'records Web Animations; CPU throttling via CDP');
    test.skip(info.project.name !== 'ipad-landscape', 'the 3-column grid');
  });

  /** 14 more orders in New (17 in all), like the inspector's rush. */
  async function busyBoard(page: Page) {
    await page.evaluate((key) => {
      const db = JSON.parse(localStorage.getItem(key)!);
      const base = db.orders.find((o: { order_no: string }) => o.order_no === 'A010');
      let n = db.counters[base.business_date] ?? 12;
      const t0 = Date.parse(base.paid_at);
      for (let i = 0; i < 14; i++) {
        n++;
        const at = new Date(t0 + (i + 1) * 30_000).toISOString();
        db.orders.push({
          ...structuredClone(base),
          id: crypto.randomUUID(),
          public_token: (crypto.randomUUID() + crypto.randomUUID()).replace(/-/g, '').slice(0, 48),
          pickup_name: `P${i}`,
          order_no: `A${String(n).padStart(3, '0')}`,
          paid_at: at,
          created_at: at
        });
      }
      db.counters[base.business_date] = n;
      localStorage.setItem(key, JSON.stringify(db));
    }, DEMO_DB_KEY);
    await page.reload();
    await expect(page.getByTestId('order-card')).toHaveCount(17);
    await page.waitForTimeout(700);
  }

  async function record(page: Page) {
    await page.addInitScript(() => {
      const rec: { cls: string; frames: string; duration: number }[] = [];
      (window as unknown as { __anims: typeof rec }).__anims = rec;
      const orig = Element.prototype.animate;
      Element.prototype.animate = function (frames, opts) {
        const o = typeof opts === 'number' ? { duration: opts } : (opts ?? {});
        rec.push({
          cls: typeof this.className === 'string' ? this.className : '',
          frames: JSON.stringify(frames),
          duration: Number(o.duration ?? 0)
        });
        return orig.call(this, frames, opts);
      };
    });
  }
  const slotAnims = async (page: Page) =>
    (
      await page.evaluate(
        () =>
          (window as unknown as { __anims: { cls: string; frames: string; duration: number }[] })
            .__anims
      )
    ).filter((a) => a.cls.includes('cardslot') && a.duration > 0 && a.frames !== '[]');

  test('a tap on the 2nd card: no diagonal slides, ≤ 100 ms to a visible change, capped work', async ({
    page
  }, info) => {
    await record(page);
    await signIn(page);
    await busyBoard(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, 'flip-before', info.project.name);
    await page.evaluate(() => {
      (window as unknown as { __anims: unknown[] }).__anims.length = 0;
    });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const second = page.getByTestId('order-card').nth(1);
    const no = await second.getAttribute('data-order-no');
    const ms = await second.getByTestId('advance').evaluate(
      (btn) =>
        new Promise<number>((resolve) => {
          const cardEl = btn.closest('[data-testid="order-card"]')!;
          const t0 = performance.now();
          const mo = new MutationObserver(() => {
            if (
              !cardEl.isConnected ||
              (btn as HTMLButtonElement).disabled ||
              cardEl.closest('[inert]')
            ) {
              mo.disconnect();
              requestAnimationFrame(() => resolve(performance.now() - t0));
            }
          });
          mo.observe(document.body, { subtree: true, childList: true, attributes: true });
          (btn as HTMLButtonElement).click();
        })
    );
    await page.waitForTimeout(120);
    await shot(page, 'flip-mid', info.project.name);
    await page.waitForTimeout(600);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await expect(card(page, no!)).toHaveCount(0);
    expect(ms, 'tap → visible change at 4x CPU (ms)').toBeLessThanOrEqual(100);

    const anims = await slotAnims(page);
    // something still glides (cards in the same row slide over)
    expect(anims.length, 'some cards glide').toBeGreaterThan(0);
    expect(anims.length, 'animations started by one tap (capped)').toBeLessThanOrEqual(12);
    // no keyframe moves a card both sideways and up/down at once
    const diagonal = anims.filter((a) =>
      [...a.frames.matchAll(/translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/g)].some(
        (m) => Math.abs(Number(m[1])) > 1 && Math.abs(Number(m[2])) > 1
      )
    );
    expect(
      diagonal.map((a) => a.frames.slice(0, 160)),
      'diagonal glides'
    ).toEqual([]);
  });

  test('reduced motion: nothing glides or fades on the busy board', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await record(page);
    await signIn(page);
    await busyBoard(page);
    await page.evaluate(() => {
      (window as unknown as { __anims: unknown[] }).__anims.length = 0;
    });
    await page.getByTestId('order-card').nth(1).getByTestId('advance').click();
    await page.waitForTimeout(500);
    expect(await slotAnims(page)).toEqual([]);
  });
});
