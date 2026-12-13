/**
 * QC4 (owner iPad, DEMO build):
 *   QC4-1 the cash order sheet only swipes closed from its grab handle or header, and
 *         closing keeps the draft (lines + name) until the order is placed or "Clear".
 * QC4_SHOTS=before|after saves screenshots to /home/claude/review/qc4-fixes/.
 */
import type { Page } from '@playwright/test';
import { touchDrag } from '../flows/helpers.ts';
import { expect, signIn, test } from './helpers.ts';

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
