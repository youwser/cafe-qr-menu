/**
 * QC4 customer side (DEMO build):
 *   QC4-3 the Popular card shows the options one-tap Add uses ("Hot · Regular"); the
 *         "Tap a drink to choose…" tip sits with the menu list, after the Popular row;
 *   QC4-4 at 200 % text on an iPhone SE the Popular cards fit (≤ 80 vw, the next one
 *         peeks in) and the row does not push the menu far below the fold;
 *   QC4-5 item sheet at 200 % text: the price and the option pills are shown whole.
 * 200 % text = the root font size doubled (larger Text Size), 375×667 viewport.
 * QC4_SHOTS=before|after saves screenshots to /home/claude/review/qc4-fixes/.
 */
import { expect, test, type Page } from '@playwright/test';
import { item, openMenu } from './helpers.ts';

const SHOTS = process.env.QC4_SHOTS;
async function shot(page: Page, name: string, project: string) {
  if (SHOTS)
    await page.screenshot({
      path: `/home/claude/review/qc4-fixes/${SHOTS}-${project}-${name}.png`
    });
}
const bigText = (page: Page) =>
  page.addStyleTag({ content: 'html { font-size: 200% !important; }' });

test.describe('QC4-3 Popular card is honest about one-tap Add', () => {
  test('the card shows the default options under the price; items without options show none', async ({
    page
  }, info) => {
    await openMenu(page);
    const latte = page.getByTestId('popular').locator('[data-popular-id="latte"]');
    const defaults = latte.getByTestId('popular-defaults');
    await expect(defaults).toHaveText('Hot · Regular');
    // under the price
    const p = (await latte.locator('.price').boundingBox())!;
    const d = (await defaults.boundingBox())!;
    expect(d.y).toBeGreaterThanOrEqual(p.y + p.height - 1);
    // the Add button says it too (accessible description)
    await expect(latte.getByTestId('popular-add')).toHaveAccessibleDescription('Hot · Regular');
    const croissant = page.getByTestId('popular').locator('[data-popular-id="croissant"]');
    await expect(croissant).toBeVisible();
    await expect(croissant.getByTestId('popular-defaults')).toHaveCount(0);
    // one-tap Add gives exactly what the card said
    await latte.getByTestId('popular-add').click();
    await expect(page.getByTestId('toast')).toContainText('Added Latte · Hot');
    await shot(page, 'popular-defaults', info.project.name);
  });

  test('the "tap a drink to choose" tip comes after the Popular row, with the menu list', async ({
    page
  }) => {
    await openMenu(page);
    const tip = page.getByTestId('hint-menu');
    await expect(tip).toBeVisible();
    const pop = (await page.getByTestId('popular').boundingBox())!;
    const tb = (await tip.boundingBox())!;
    expect(tb.y, 'tip below the Popular row').toBeGreaterThanOrEqual(pop.y + pop.height - 1);
    const tabs = (await page.getByTestId('cat-tabs').boundingBox())!;
    expect(tb.y + tb.height, 'tip above the category tabs').toBeLessThanOrEqual(tabs.y + 1);
  });
});

test.describe('200 % text on an iPhone SE', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('QC4-4 Popular cards are at most 80 vw wide, the next card peeks in, and the row stays short', async ({
    page
  }, info) => {
    await openMenu(page);
    await bigText(page);
    await page.getByTestId('hint-menu').getByRole('button', { name: 'Dismiss tip' }).click();
    await page.waitForTimeout(300);
    await shot(page, 'se-200-menu', info.project.name);
    const vw = 375;
    const cards = page.getByTestId('popular').getByTestId('popular-item');
    const boxes = await cards.evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { x: r.x, w: r.width };
      })
    );
    for (const b of boxes) expect(b.w, 'card width').toBeLessThanOrEqual(vw * 0.8 + 1);
    expect(boxes[1]!.x, 'the next card peeks in').toBeLessThan(vw - 24);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(vw);
    // the row does not push the menu far below the fold
    const row = (await page.getByTestId('popular').boundingBox())!;
    expect(row.height, 'Popular row height').toBeLessThanOrEqual(667 * 0.5);
    // the Add button and the whole name still show
    const first = cards.first();
    await expect(first.getByTestId('popular-add')).toBeInViewport();
    expect(await first.locator('.name').evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(
      true
    );
  });

  test('QC4-5 item sheet: the price is not cut off and "Regular" stays inside its pill', async ({
    page
  }, info) => {
    await openMenu(page);
    await bigText(page);
    await item(page, 'americano').locator('.item__main').click();
    const sheet = page.getByTestId('item-sheet');
    await expect(sheet).toBeVisible();
    await page.waitForTimeout(400);
    await shot(page, 'se-200-sheet', info.project.name);
    const base = sheet.locator('.base');
    await expect(base).toHaveText('RM 9.00');
    const bb = (await base.boundingBox())!;
    expect(bb.x + bb.width, 'price inside the screen').toBeLessThanOrEqual(375 - 8);
    expect(await base.evaluate((e) => e.scrollWidth <= e.clientWidth + 1)).toBe(true);
    // every option label fits inside its pill, and every pill inside its group
    const spill = await sheet.locator('.seg__opt').evaluateAll((opts) =>
      opts.flatMap((o) => {
        const s = o.querySelector('span')!;
        const seg = o.closest('.seg')!.getBoundingClientRect();
        const r = s.getBoundingClientRect();
        const bad =
          s.scrollWidth > s.clientWidth + 1 ||
          r.left < seg.left - 1 ||
          r.right > seg.right + 1 ||
          r.right > window.innerWidth;
        return bad ? [s.textContent] : [];
      })
    );
    expect(spill, 'option labels that spill out').toEqual([]);
    await expect(sheet.getByText('Regular', { exact: true })).toBeVisible();
  });
});
