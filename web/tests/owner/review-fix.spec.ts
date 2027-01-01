// Outside review, 28 Dec 2026 (owner side). Demo build, iPad landscape + portrait.
import type { Page } from '@playwright/test';
import { card, expect, readDb, signIn, test } from './helpers.ts';

const controls = { add: 'Simulate online order', drop: 'Drop connection', back: 'Reconnect' };

/** Centre of a button, as a finger would hit it. */
async function centre(page: Page, locator: ReturnType<Page['locator']>) {
  await locator.scrollIntoViewIfNeeded();
  const b = (await locator.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}
const pending = async (page: Page, no: string) =>
  (await readDb(page)).orders.find((o) => o.order_no === no)!.cash_pending;

for (const gap of [300, 900, 2000, 4000]) {
  test(`H1 a second tap ${gap} ms after Start preparing never reaches a money button`, async ({
    page
  }) => {
    await signIn(page);
    const advance = card(page, 'A010').getByTestId('advance');
    const at = await centre(page, advance);
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(gap);
    const under = await page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent ?? '',
      at
    );
    expect(under).not.toMatch(/Mark paid|Refunded/);
    await page.mouse.click(at.x, at.y);
    await page.waitForTimeout(400);
    expect(await pending(page, 'A011'), 'A011 must still be unpaid').toBe(true);
    await expect(page.getByTestId('toast').filter({ hasText: 'marked paid' })).toHaveCount(0);
  });
}

test('H1 the place is held until she touches something else; then the list closes up', async ({
  page
}) => {
  await signIn(page);
  await card(page, 'A010').getByTestId('advance').click();
  const held = page.locator('[data-held="A010"]');
  await expect(held).toContainText('moved to Preparing');
  await expect(card(page, 'A010')).toHaveCount(0);
  await page.getByRole('heading', { name: 'Orders', level: 1 }).click();
  await expect(held).toHaveCount(0);
});

test('H1 Mark paid asks first, away from the finger, and Undo stays on the card for 60 s', async ({
  page
}) => {
  await page.clock.install();
  await signIn(page);
  await page.clock.runFor(700); // tap guard after "Not now"
  const mark = card(page, 'A011').getByRole('button', { name: /Mark paid/ });
  const at = await centre(page, mark);
  await page.mouse.click(at.x, at.y);
  const dialog = page.getByRole('dialog', { name: 'Cash for #A011?' });
  await expect(dialog).toBeVisible();
  await page.clock.runFor(1000);
  const box = (await dialog.boundingBox())!;
  expect(at.y < box.y || at.y > box.y + box.height, 'dialog is clear of the tap').toBe(true);
  await page.mouse.click(at.x, at.y); // the second tap lands outside the dialog
  expect(await pending(page, 'A011')).toBe(true);
  await dialog.getByRole('button', { name: /Yes, I have RM/ }).click();
  await expect.poll(() => pending(page, 'A011')).toBe(false);
  await page.clock.runFor(50_000);
  await card(page, 'A011').getByRole('button', { name: 'Undo paid' }).click();
  await page.clock.runFor(1000);
  await expect.poll(() => pending(page, 'A011')).toBe(true);
});

test('H2 the header and offline bar stay on screen when scrolled', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('tab-open').click();
  await page.getByTestId('board-scroll').evaluate((el) => el.scrollTo(0, 2000));
  await page.getByTestId('board-scroll').evaluate((el) => el.scrollTo(0, 0));
  await page.getByRole('button', { name: controls.drop }).click();
  await page.getByTestId('board-scroll').evaluate((el) => el.scrollTo(0, 900));
  await expect(page.getByTestId('reconnecting')).toBeInViewport();
  await expect(page.getByTestId('reconnecting')).toContainText('No internet');
  await expect(page.getByTestId('conn-state')).toBeInViewport();
});

/** Count chimes: every note is one oscillator start. */
async function countNotes(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { notes: number[] };
    w.notes = [];
    const start = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function (when?: number) {
      w.notes.push(this.frequency.value);
      start.call(this, when);
    };
  });
}
const notes = (page: Page) => page.evaluate(() => (window as unknown as { notes: number[] }).notes);

test('H3 a new order chimes again until she touches the screen; offline has its own sound', async ({
  page
}) => {
  await countNotes(page);
  await page.clock.install();
  await signIn(page, { shift: 'keep' });
  await page.getByTestId('shift-prompt-start').click();
  await page.clock.runFor(2000);
  const base = (await notes(page)).length;
  // add the order without touching the screen
  await page.getByRole('button', { name: controls.add }).dispatchEvent('click');
  await page.clock.runFor(1000);
  expect((await notes(page)).length).toBe(base + 2);
  await page.clock.runFor(26_000);
  expect((await notes(page)).length).toBe(base + 4);
  await page.getByRole('heading', { name: 'Orders', level: 1 }).click();
  await page.clock.runFor(60_000);
  expect((await notes(page)).length).toBe(base + 4);
  await page.getByRole('button', { name: controls.drop }).click();
  await page.clock.runFor(10_000);
  expect((await notes(page)).length).toBe(base + 4);
  await page.clock.runFor(20_000);
  expect((await notes(page)).slice(base + 4)).toContain(440);
});

test('H3 sound off is said plainly and one tap fixes it', async ({ page }) => {
  await signIn(page);
  const warn = page.getByTestId('sound-off');
  await expect(warn).toContainText('Sound is off');
  await expect(warn).toBeInViewport();
  await page.getByTestId('start-shift').click();
  await expect(page.getByTestId('shift-on')).toBeVisible();
  await expect(warn).toHaveCount(0);
});

test('M5 new orders below the fold are announced', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('tab-open').click();
  for (let i = 0; i < 4; i++) await page.getByRole('button', { name: controls.add }).click();
  const cue = page.getByTestId('new-below');
  await expect(cue).toContainText('New orders below');
  // all four have arrived and the count has settled
  const count = async () => Number(/(\d+)$/.exec((await cue.textContent())!.trim())![1]);
  await expect
    .poll(async () => (await count()) === (await page.waitForTimeout(400), await count()))
    .toBe(true);
  const hidden = await count();
  await cue.click();
  // the first one out of sight comes into view, so fewer are left below
  await expect
    .poll(async () =>
      (await cue.count()) ? Number(/(\d+)$/.exec((await cue.textContent())!.trim())![1]) : 0
    )
    .toBeLessThan(hidden);
});

test('M5b the "below" cue never covers the tabs or the header', async ({ page }) => {
  await signIn(page);
  for (const size of [page.viewportSize()!, { width: 390, height: 664 }]) {
    await page.setViewportSize(size);
    await page.getByTestId('tab-open').click();
    for (let i = 0; i < 4; i++) await page.getByRole('button', { name: controls.add }).click();
    const scroller = page.getByTestId('board-scroll');
    await scroller.evaluate((el) => el.scrollTo(0, 0));
    const cue = page.getByTestId('new-below');
    await expect(cue).toBeVisible();
    const c = (await cue.boundingBox())!;
    // inside the scrolling area, so never over the toast strip under it
    const area = (await scroller.boundingBox())!;
    expect(c.y + c.height).toBeLessThanOrEqual(area.y + area.height);
    for (const id of ['tab-new', 'tab-preparing', 'tab-ready', 'tab-done', 'new-cash-order']) {
      const b = (await page.getByTestId(id).boundingBox())!;
      const overlap =
        c.x < b.x + b.width && b.x < c.x + c.width && c.y < b.y + b.height && b.y < c.y + c.height;
      expect(overlap, `${id} at ${size.width}x${size.height}`).toBe(false);
    }
    await page.screenshot({
      path: `test-results/review-shots/${test.info().project.name}-below-cue-${size.width}.png`
    });
  }
});

test('M6 offline actions say they did not save, and nothing moves', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: controls.drop }).click();
  await card(page, 'A010').getByTestId('advance').click();
  await expect(page.getByTestId('toast')).toContainText('Not saved');
  await expect(card(page, 'A010')).toBeVisible();
  expect((await readDb(page)).orders.find((o) => o.order_no === 'A010')!.status).toBe('received');
});

test('H5 Payments: alert on the board, check an unpaid order, sort a problem', async ({ page }) => {
  await signIn(page);
  await expect(page.getByTestId('pay-alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Payment problem' }).click();
  await page
    .getByRole('link', { name: /Payments/ })
    .first()
    .click();
  await expect(page.getByTestId('pay-issue')).toContainText('Customer paid twice');
  const row = page.getByTestId('unpaid-row').filter({ hasText: 'Devi' });
  await expect(row).toContainText('1× Latte');
  await row.getByRole('button', { name: 'Check payment' }).click();
  await expect(page.getByTestId('check-answer')).toContainText('Not paid yet');
  await page.getByRole('button', { name: 'I sorted it' }).click();
  await page.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(page.getByTestId('pay-issue')).toHaveCount(0);
});

test('M2 cancel a collected order, then tick it Refunded with undo', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('tab-done').click();
  await card(page, 'A001').getByTestId('card-more').click();
  await page.getByRole('button', { name: 'Cancel / refund' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }).click();
  await page.getByTestId('pay-alert').click();
  const row = page.getByTestId('refund-row').filter({ hasText: '#A001' });
  await row.getByRole('button', { name: 'Refunded' }).click();
  await expect(row).toContainText('Given back');
  await row.getByRole('button', { name: 'Undo' }).click();
  await expect(row.getByRole('button', { name: 'Refunded' })).toBeVisible();
});

test('H6 add an item, change a price (confirming an unusual one), edit hours', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Menu' }).click();
  await page.getByTestId('add-item').click();
  const form = page.getByTestId('edit-dialog');
  await form.getByLabel('Name', { exact: true }).fill('Kopi C');
  await form.getByLabel('Price (RM)').fill('5,50');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toContainText('Type the price like 12.50');
  await form.getByLabel('Price (RM)').fill('5.50');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('menu-row').filter({ hasText: 'Kopi C' })).toContainText('RM 5.50');

  await page.getByTestId('edit-latte').click();
  await form.getByLabel('Name', { exact: true }).fill('House Latte');
  await expect(form.getByTestId('translation-warning')).toBeVisible();
  await form.getByLabel('Price (RM)').fill('120');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('unusual-price')).toContainText('RM 12.00 → RM 120.00');
  await page.getByRole('button', { name: 'No, change it' }).click();
  await form.getByLabel('Price (RM)').fill('12.50');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('menu-row').filter({ hasText: 'House Latte' })).toContainText(
    'RM 12.50'
  );

  await page.getByRole('button', { name: 'Online order hours' }).click();
  await form.getByLabel('No set hours').uncheck();
  await form.getByLabel('Monday To').fill('07:00');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toContainText('Monday: closing time must be after opening time');
  await form.getByLabel('Monday To').fill('14:00');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form).toHaveCount(0);
});

test('M1/H4 end of day: cash figures, payout note, end the day pauses, reminder at start', async ({
  page
}) => {
  await signIn(page);
  await page.getByRole('link', { name: 'Sales' }).click();
  const eod = page.getByTestId('end-of-day');
  await expect(eod).toContainText('payout will be less');
  await expect(page.getByTestId('eod-pending')).toHaveText('RM 5.00');
  await page.getByTestId('end-day').click();
  await page.getByTestId('eod-pause').click();
  await expect(page.getByTestId('eod-paused')).toBeVisible();
  await page.getByRole('button', { name: 'Done' }).click();
  await page.reload();
  await page.evaluate(() => localStorage.removeItem('kopi-staff-shift-dismissed-v1'));
  await page.getByRole('link', { name: 'Orders' }).click();
  await page.waitForURL(/\/staff$/);
  await page.reload();
  await expect(page.getByTestId('shift-online-warning')).toContainText('PAUSED');
});

test('M8 forgot password sends a reset link', async ({ page }) => {
  await page.goto('/staff/login');
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByRole('button', { name: 'Forgot password?' }).click();
  await expect(page.getByRole('status')).toContainText('reset link');
});

test('screenshots of the changed screens', async ({ page }, info) => {
  const shot = (name: string) =>
    page.screenshot({ path: `test-results/review-shots/${info.project.name}-${name}.png` });
  await page.goto('/staff/login');
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  await shot('01-login');
  await signIn(page, { shift: 'keep' });
  await shot('02-shift');
  await page.getByRole('button', { name: 'Not now' }).click();
  await shot('03-board');
  await page.getByRole('button', { name: 'Payment problem' }).click();
  await page.getByTestId('tab-open').click();
  await card(page, 'A008').getByTestId('advance').click();
  await card(page, 'A007').getByTestId('advance').click();
  await shot('04-held');
  await page.getByRole('button', { name: controls.drop }).click();
  await page.getByTestId('board-scroll').evaluate((el) => el.scrollTo(0, 500));
  await shot('05-offline-scrolled');
  await page.getByRole('button', { name: controls.back }).click();
  await page.getByTestId('board-scroll').evaluate((el) => el.scrollTo(0, 0));
  await card(page, 'A011')
    .getByRole('button', { name: /Mark paid/ })
    .click();
  await shot('06-confirm-paid');
  await page.getByRole('button', { name: 'Not yet' }).click();
  await page
    .getByRole('link', { name: /Payments/ })
    .first()
    .click();
  await shot('07-payments');
  await page.getByRole('link', { name: 'Menu' }).click();
  await shot('08-menu');
  await page.getByTestId('edit-latte').click();
  await shot('09-item-editor');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Online order hours' }).click();
  await page.getByLabel('No set hours').uncheck();
  await shot('10-hours');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('link', { name: 'Sales' }).click();
  await page.getByTestId('end-day').scrollIntoViewIfNeeded();
  await shot('11-eod');
  await page.getByTestId('end-day').click();
  await shot('12-end-day');
});
