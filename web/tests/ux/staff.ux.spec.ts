import { expect, test, type Page } from '@playwright/test';
import {
  clickToFeedback,
  contrastIssues,
  horizontalOverflow,
  installVitals,
  metric,
  shot,
  smallTargets,
  throttle,
  timeUntil,
  vitals
} from './helpers.ts';

// Staff iPad app on the DEMO build (docs/ux-test-plan.md, section "Staff iPad").
// Seed: New = A010 Hafiz, A011 Walk-in (unpaid cash), A012 Siti. Almond Croissant sold out.
// IDs (ST-x) match the plan.

async function signIn(page: Page) {
  await page.goto('/staff');
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  // The board opens with the "Start your shift" prompt; these checks run with the shift off.
  await page
    .getByRole('dialog', { name: 'Start your shift' })
    .getByRole('button', { name: 'Not now' })
    .click();
  await expect(page.getByTestId('conn-state')).toHaveAttribute('data-state', 'live');
  await expect(page.locator('[data-order-no="A010"]')).toBeVisible();
}
const card = (page: Page, no: string) => page.locator(`[data-order-no="${no}"]`);

test('ST-1 cold start on Fast 4G: login LCP ≤ 2.5 s, board ≤ 1.5 s after Sign in, CLS ≤ 0.1', async ({
  page
}, info) => {
  await installVitals(page);
  await throttle(page, 'fast-4g');
  await page.goto('/staff');
  await page.getByRole('button', { name: 'Sign in' }).waitFor();
  const loginReady = await timeUntil(page, `document.querySelector('form button[type=submit]')`);
  const lcp = (await vitals(page)).lcp;
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password').fill('demo');
  const t0 = await page.evaluate(() => performance.now());
  await page.getByRole('button', { name: 'Sign in' }).click();
  const tBoard = await timeUntil(page, `document.querySelector('[data-order-no="A010"]')`);
  const v = await vitals(page);
  const res = {
    loginReadyMs: Math.round(loginReady),
    loginLcpMs: Math.round(lcp),
    signInToBoardMs: Math.round(tBoard - t0),
    cls: v.cls,
    shifts: v.shifts
  };
  metric(info, 'ST-1 cold start fast-4g', res, lcp <= 2500 && tBoard - t0 <= 1500 && v.cls <= 0.1);
  await shot(page, info, 'board');
  expect(lcp).toBeLessThanOrEqual(2500);
  expect(tBoard - t0).toBeLessThanOrEqual(1500);
  expect(v.cls, v.shifts.join('\n')).toBeLessThanOrEqual(0.1);
});

test('ST-2 tap response at 4× CPU: visible change ≤ 100 ms, input→paint ≤ 200 ms for every tap', async ({
  page
}, info) => {
  await installVitals(page);
  await signIn(page);
  await throttle(page, 'cpu-only');
  // (a) In-page clock from the tap to the DOM change being visible (next frame).
  const feedback = {
    advance: await clickToFeedback(
      page,
      '[data-order-no="A010"] [data-testid="advance"]',
      `document.querySelector('[data-testid="count-new"]')?.textContent?.trim() === '2'`
    ),
    tabSwitch: await clickToFeedback(
      page,
      '[data-testid="tab-preparing"]',
      `document.querySelector('[data-testid="tab-preparing"]')?.getAttribute('aria-selected') === 'true'`
    ),
    openCashSheet: await clickToFeedback(
      page,
      '[data-testid="new-cash-order"]',
      `document.querySelector('[data-testid="cash-sheet"][open] [data-item-id="latte"]')?.getBoundingClientRect().height > 0`
    ),
    addTile: await clickToFeedback(
      page,
      '[data-item-id="croissant"]',
      `document.querySelector('[data-testid="ticket-lines"]')?.textContent?.includes('Butter Croissant')`
    )
  };
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('cash-sheet')).toBeHidden();
  // (b) Event Timing (input → next paint) for real taps.
  const timed = async (act: () => Promise<unknown>) => {
    const n = (await vitals(page)).events.length;
    await act();
    await page.waitForTimeout(300); // entries arrive after the next frame
    const ev = (await vitals(page)).events
      .slice(n)
      .filter(([name]) => /pointer|click|touch|key/.test(name))
      .map(([, d]) => d);
    return Math.round(Math.max(0, ...ev)); // 0 = under 16 ms
  };
  const sheet = page.getByTestId('cash-sheet');
  await page.getByTestId('tab-new').tap();
  const paint = {
    advance: await timed(() => card(page, 'A011').getByTestId('advance').tap()),
    tabSwitch: await timed(() => page.getByTestId('tab-preparing').tap()),
    openCashSheet: await timed(() => page.getByTestId('new-cash-order').tap()),
    addTile: await timed(() => sheet.locator('[data-item-id="croissant"]').tap()),
    openOptions: await timed(() => sheet.locator('[data-item-id="latte"]').tap()),
    chooseIced: await timed(() => sheet.getByRole('radio', { name: /^Iced/ }).tap()),
    addWithOptions: await timed(() => sheet.getByTestId('opt-add').tap())
  };
  await expect(sheet.getByTestId('ticket-lines')).toContainText('Latte');
  const round = (o: Record<string, number>) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v)]));
  const worstFeedback = Math.max(...Object.values(feedback));
  const worstPaint = Math.max(...Object.values(paint));
  metric(
    info,
    'ST-2 tap response',
    { visibleChangeMs: round(feedback), inputToPaintMs: paint },
    worstFeedback <= 100 && worstPaint <= 200
  );
  expect(round(feedback), 'visible change ≤ 100 ms').toEqual(
    Object.fromEntries(Object.entries(round(feedback)).map(([k, v]) => [k, Math.min(v, 100)]))
  );
  expect(paint, 'input→paint ≤ 200 ms').toEqual(
    Object.fromEntries(Object.entries(paint).map(([k, v]) => [k, Math.min(v, 200)]))
  );
});

test('ST-3 double-tap on "Start preparing" advances only that one order', async ({
  page
}, info) => {
  await signIn(page);
  const count = async (tab: string) => Number(await page.getByTestId(`count-${tab}`).textContent());
  const before = { new: await count('new'), preparing: await count('preparing') };
  const btn = card(page, 'A010').getByTestId('advance');
  const box = (await btn.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  // Two quick taps at the same spot (~130 ms apart), as a hurried thumb would do.
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(130);
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(800);
  const after = { new: await count('new'), preparing: await count('preparing') };
  const movedOrders = before.new - after.new;
  const a011 =
    (await card(page, 'A011').count()) &&
    (await page.getByTestId('tab-new').getAttribute('aria-selected')) === 'true'
      ? 'still New'
      : 'moved';
  metric(
    info,
    'ST-3 double tap advance',
    { before, after, ordersAdvancedByOneDoubleTap: movedOrders, a011 },
    movedOrders === 1
  );
  await shot(page, info, 'after-double-tap');
  // The next card (A011) slides under the finger; the second tap must not advance it.
  expect(movedOrders, 'second tap advanced the next card that slid under the finger').toBe(1);
});

test('ST-3b double taps on Mark paid, Create order and the sheet × do nothing extra', async ({
  page
}, info) => {
  await signIn(page);
  // On a 3-column landscape board A011's Mark paid sits where "Not now" was: wait out the
  // tap guard so the first tap below is a fresh tap, not the second of a double tap.
  await page.waitForTimeout(700);
  const count = async (tab: string) => Number(await page.getByTestId(`count-${tab}`).textContent());
  const dbl = async (l: ReturnType<Page['locator']>) => {
    const b = (await l.boundingBox())!;
    const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(130);
    await page.touchscreen.tap(x, y);
    await page.waitForTimeout(700);
  };
  // Mark paid on A011: the button disappears and "Cancel order" moves up under the finger.
  const newBefore = await count('new');
  await dbl(card(page, 'A011').getByRole('button', { name: 'Mark paid' }));
  // money always asks first: the double tap only opened the question
  const askedFirst = !(await card(page, 'A011').getByTestId('pay-badge').textContent())?.includes(
    'Paid ·'
  );
  await page.getByRole('button', { name: /Yes, I have RM/ }).click();
  await page.waitForTimeout(700);
  const markPaid = {
    askedFirst,
    paid: (await card(page, 'A011').getByTestId('pay-badge').textContent())?.includes('Paid'),
    stillNew: (await count('new')) === newBefore
  };
  // Create order: the sheet closes and the board is under the finger.
  await page.getByTestId('new-cash-order').click();
  await page.getByTestId('cash-sheet').locator('[data-item-id="croissant"]').click();
  const before = { new: await count('new'), preparing: await count('preparing') };
  await dbl(page.getByTestId('cash-create'));
  const after = { new: await count('new'), preparing: await count('preparing') };
  const create = {
    created: after.new === before.new + 1,
    nothingAdvanced: after.preparing === before.preparing
  };
  // Back to orders (top left of the sheet): the nav rail / board header is under it.
  await page.getByTestId('new-cash-order').click();
  await dbl(page.getByRole('button', { name: 'Back to orders' }));
  const close = {
    stillSignedIn: !page.url().includes('/login'),
    shiftNotStarted: await page.getByTestId('start-shift').isVisible()
  };
  const res = { markPaid, create, close };
  metric(
    info,
    'ST-3b other double taps',
    res,
    Object.values(res).every((o) => Object.values(o).every(Boolean))
  );
  expect(res).toEqual({
    markPaid: { askedFirst: true, paid: true, stillNew: true },
    create: { created: true, nothingAdvanced: true },
    close: { stillSignedIn: true, shiftNotStarted: true }
  });
});

test('ST-4 three-item cash order: ≤ 9 taps (incl. one category tap), each step responsive', async ({
  page
}, info) => {
  await signIn(page);
  await throttle(page, 'cpu-only');
  let taps = 0;
  const tap = async (l: ReturnType<Page['locator']>) => {
    taps++;
    await l.click();
  };
  const t0 = Date.now();
  await tap(page.getByTestId('new-cash-order'));
  const sheet = page.getByTestId('cash-sheet');
  // Typical walk-up: 1 iced Latte, 1 Kopi Peng (iced-only, defaults), 1 Butter Croissant.
  const inView = {} as Record<string, boolean>;
  for (const id of ['latte', 'kopipeng', 'croissant'])
    inView[id] = await sheet.locator(`[data-item-id="${id}"]`).evaluate((el) => {
      const r = el.getBoundingClientRect();
      const box = el.closest('.tiles')!.getBoundingClientRect();
      return r.top >= box.top && r.bottom <= box.bottom && r.bottom <= innerHeight;
    });
  await tap(sheet.locator('[data-item-id="latte"]'));
  await tap(sheet.getByTestId('option-panel').getByRole('radio', { name: /^Iced/ }));
  await tap(sheet.getByTestId('opt-add'));
  await tap(sheet.locator('[data-item-id="kopipeng"]'));
  await tap(sheet.getByTestId('opt-add'));
  if (!(await sheet.locator('[data-item-id="croissant"]').isVisible()) || !inView.croissant) {
    // must use a category chip first (one extra tap)
    await tap(sheet.getByRole('button', { name: 'Pastry & Snacks' }));
  }
  await tap(sheet.locator('[data-item-id="croissant"]'));
  await expect(sheet.getByTestId('cash-total')).toHaveText('RM 27.50'); // 13.00 + 6.50 + 8.00
  await shot(page, info, 'cash-sheet-3-items');
  await tap(sheet.getByTestId('cash-create'));
  await expect(page.getByTestId('toast')).toContainText('#A013 created · RM 27.50');
  const appMs = Date.now() - t0;
  // appMs includes Playwright's actionability checks; human time is measured on trial day (M-S1).
  metric(
    info,
    'ST-4 three-item cash order',
    { taps, scriptedMsIncludingRunnerOverhead: appMs, tilesInViewWithoutScroll: inView },
    taps <= 9
  );
  expect(taps).toBeLessThanOrEqual(9);
});

test('ST-5 undo: one tap, offered ≥ 4.5 s, and each recently advanced order keeps its own undo', async ({
  page
}, info) => {
  await signIn(page);
  await card(page, 'A010').getByTestId('advance').click();
  await page.waitForTimeout(4500);
  const undo = page.getByTestId('toast').getByRole('button', { name: 'Undo', exact: true });
  const toastUndoAfter4500 = await undo.isVisible();
  await undo.click();
  await expect(page.getByTestId('toast')).toContainText('#A010 moved back to Received');
  await expect(page.getByTestId('count-new')).toHaveText('3');
  // Two orders advanced quickly: the toast offers the last one; the first keeps its own undo.
  await card(page, 'A010').getByTestId('advance').click();
  await page.waitForTimeout(700);
  await card(page, 'A012').getByTestId('advance').click();
  await page.getByTestId('tab-preparing').click();
  const cardUndo = card(page, 'A010').getByTestId('card-undo');
  await expect(cardUndo).toHaveText('Undo · back to Received');
  await shot(page, info, 'card-undo');
  await cardUndo.click();
  await expect(page.getByTestId('toast')).toContainText('#A010 moved back to Received');
  await expect(card(page, 'A010')).toHaveCount(0); // left the Preparing tab
  await expect(card(page, 'A012').getByTestId('card-undo')).toBeVisible();
  metric(info, 'ST-5 undo', { toastUndoAfter4500, perCardUndo: true }, toastUndoAfter4500);
  expect(toastUndoAfter4500).toBe(true);
});

test('ST-6 reconnect: banner ≤ 1 s after drop, missed orders shown ≤ 2 s after reconnect', async ({
  page,
  context
}, info) => {
  await signIn(page);
  let t = Date.now();
  await page.getByRole('button', { name: 'Drop connection' }).click();
  await expect(page.getByTestId('reconnecting')).toBeVisible({ timeout: 1000 });
  const bannerMs = Date.now() - t;
  await page.getByRole('button', { name: 'Simulate online order' }).click();
  t = Date.now();
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(card(page, 'A013')).toBeVisible({ timeout: 2000 });
  const catchUpMs = Date.now() - t;
  await shot(page, info, 'reconnected');

  // The device itself goes offline (hotspot drops): banner, then recovery when back.
  t = Date.now();
  await context.setOffline(true);
  await expect(page.getByTestId('reconnecting')).toBeVisible({ timeout: 1000 });
  const offlineBannerMs = Date.now() - t;
  await shot(page, info, 'device-offline');
  // Acting while offline must not silently lose the tap.
  await card(page, 'A010').getByTestId('advance').click();
  await page.waitForTimeout(500);
  const offlineActionToast = await page
    .getByTestId('toast')
    .textContent()
    .catch(() => null);
  t = Date.now();
  await context.setOffline(false);
  let recovered = true;
  try {
    await expect(page.getByTestId('reconnecting')).toHaveCount(0, { timeout: 5000 });
  } catch {
    recovered = false;
  }
  const res = {
    bannerMs,
    catchUpMs,
    offlineBannerMs,
    offlineActionToast,
    deviceBackOnlineBannerClearedMs: recovered ? Date.now() - t : null
  };
  metric(info, 'ST-6 reconnect', res, bannerMs <= 1000 && catchUpMs <= 2000 && recovered);
  expect(recovered, 'banner still "Reconnecting…" 5 s after the device is back online').toBe(true);
});

test('ST-7 readable at arm’s length: order no ≥ 24 px, name/items/actions ≥ 16 px, no staff text < 13 px', async ({
  page
}, info) => {
  await signIn(page);
  const tiny = (root: string) =>
    page.evaluate((root) => {
      return [...document.querySelectorAll(`${root} *`)]
        .filter((e) => !e.closest('.demobar, .sr-only') && e.getBoundingClientRect().height > 0)
        .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()))
        .map((e) => ({
          t: e.textContent!.trim().slice(0, 24),
          px: parseFloat(getComputedStyle(e).fontSize)
        }))
        .filter((x) => x.px < 13);
    }, root);
  const sizes = await page.evaluate(() => {
    const px = (sel: string) =>
      Math.min(
        ...[...document.querySelectorAll(sel)].map((e) => parseFloat(getComputedStyle(e).fontSize))
      );
    return {
      orderNo: px('.ono'),
      name: px('.oname'),
      lines: px('.olines li'),
      action: px('[data-testid="advance"]')
    };
  });
  const found: Record<string, unknown> = { board: await tiny('.staff') };
  await page.getByTestId('new-cash-order').click();
  found.sheet = await tiny('[data-testid="cash-sheet"]');
  await page.getByTestId('cash-sheet').locator('[data-item-id="latte"]').click();
  found.optionPanel = await tiny('[data-testid="option-panel"]');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Menu' }).click();
  await expect(page.getByTestId('pause-panel')).toBeVisible();
  found.menu = await tiny('.staff');
  await page.getByRole('link', { name: 'Sales' }).click();
  await expect(page.getByTestId('kpi-orders')).toBeVisible();
  found.sales = await tiny('.staff');
  const bad = Object.values(found).flat().length;
  metric(info, 'ST-7 font sizes', { ...sizes, under13px: found }, sizes.orderNo >= 24 && bad === 0);
  expect(sizes.orderNo).toBeGreaterThanOrEqual(24);
  expect(Math.min(sizes.name, sizes.lines, sizes.action)).toBeGreaterThanOrEqual(16);
  expect(found).toEqual({ board: [], sheet: [], optionPanel: [], menu: [], sales: [] });
});

test('ST-8 contrast AA on board, cash sheet and menu page', async ({ page }, info) => {
  await signIn(page);
  const board = await contrastIssues(page, '.staff');
  await page.getByTestId('new-cash-order').click();
  const sheet = await contrastIssues(page, '[data-testid="cash-sheet"]');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Menu' }).click();
  await expect(page.getByTestId('pause-panel')).toBeVisible();
  const menu = await contrastIssues(page, '.staff');
  const res = { board, sheet, menu };
  metric(info, 'ST-8 contrast', res, !board.length && !sheet.length && !menu.length);
  expect(res).toEqual({ board: [], sheet: [], menu: [] });
});

test('ST-9 touch targets ≥ 48 px (board, cash sheet, option panel, toast, menu, sales)', async ({
  page
}, info) => {
  await signIn(page);
  const found: Record<string, unknown> = {};
  await card(page, 'A010').getByTestId('advance').click(); // toast with Undo + close
  found.board = await smallTargets(page, 48, '.staff');
  found.toast = await smallTargets(page, 48, '.toastwrap');
  await page.getByTestId('new-cash-order').click();
  found.sheet = await smallTargets(page, 48, '[data-testid="cash-sheet"]');
  await page.getByTestId('cash-sheet').locator('[data-item-id="latte"]').click();
  // measure the panel at rest, not mid-way through its entrance motion (a scaled
  // ancestor reads 47.x px under load)
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity)
  );
  found.optionPanel = await smallTargets(page, 48, '[data-testid="option-panel"]');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await page.getByRole('link', { name: 'Menu' }).click();
  await expect(page.getByTestId('pause-panel')).toBeVisible();
  found.menu = await smallTargets(page, 48, '.staff');
  await page.getByRole('link', { name: 'Sales' }).click();
  await expect(page.getByTestId('kpi-orders')).toBeVisible();
  found.sales = await smallTargets(page, 48, '.staff');
  const bad = Object.values(found).flat().length;
  metric(info, 'ST-9 touch targets', found, bad === 0);
  expect(found).toEqual({ board: [], toast: [], sheet: [], optionPanel: [], menu: [], sales: [] });
});

test('ST-10 reduced motion respected; no running animations on the board', async ({
  page
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await signIn(page);
  await card(page, 'A010').getByTestId('advance').click();
  const anims = await page.evaluate(() =>
    document.getAnimations().map((a) => (a as CSSAnimation).animationName ?? a.constructor.name)
  );
  metric(info, 'ST-10 reduced motion', { runningAnimations: anims }, anims.length === 0);
  expect(anims).toEqual([]);
});

test('ST-11 200% zoom (iPad text size max): no sideways scroll, actions reachable', async ({
  page
}, info) => {
  await signIn(page);
  const vp = page.viewportSize()!;
  await page.setViewportSize({
    width: Math.round(vp.width / 2),
    height: Math.round(vp.height / 2)
  });
  const overflow = await horizontalOverflow(page);
  await card(page, 'A010').getByTestId('advance').scrollIntoViewIfNeeded();
  await expect(card(page, 'A010').getByTestId('advance')).toBeInViewport();
  await shot(page, info, 'zoom-200-board');
  await page.getByTestId('new-cash-order').click();
  await page.getByTestId('cash-sheet').locator('[data-item-id="croissant"]').click();
  const create = page.getByTestId('cash-create');
  await create.scrollIntoViewIfNeeded();
  await expect(create).toBeInViewport();
  const sheetOverflow = await page
    .getByTestId('cash-sheet')
    .evaluate((d) => d.scrollWidth - d.clientWidth);
  await shot(page, info, 'zoom-200-cash-sheet');
  metric(info, 'ST-11 zoom 200%', { overflow, sheetOverflow }, overflow <= 0 && sheetOverflow <= 0);
  expect(overflow).toBeLessThanOrEqual(0);
  expect(sheetOverflow).toBeLessThanOrEqual(0);
});

test('ST-12 rotating the iPad keeps the half-entered cash ticket', async ({ page }, info) => {
  await signIn(page);
  await page.getByTestId('new-cash-order').click();
  const sheet = page.getByTestId('cash-sheet');
  await sheet.locator('[data-item-id="croissant"]').click();
  await sheet.getByTestId('cash-name').fill('Ali');
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.height, height: vp.width });
  await expect(sheet.getByTestId('ticket-lines')).toContainText('Butter Croissant');
  await expect(sheet.getByTestId('cash-name')).toHaveValue('Ali');
  const overflow = await horizontalOverflow(page);
  await shot(page, info, 'rotated-cash-sheet');
  metric(info, 'ST-12 rotation', { overflow }, overflow <= 0);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('ST-13 reload keeps the owner signed in and the board back ≤ 1.5 s (Fast 4G, warm cache)', async ({
  page
}, info) => {
  await signIn(page);
  await installVitals(page);
  await throttle(page, 'fast-4g');
  await page.reload();
  const ms = await timeUntil(page, `document.querySelector('[data-order-no="A010"]')`);
  const onLogin = page.url().includes('/login');
  metric(
    info,
    'ST-13 reload',
    { boardMs: Math.round(ms), sentToLogin: onLogin },
    !onLogin && ms <= 1500
  );
  expect(onLogin).toBe(false);
  expect(ms).toBeLessThanOrEqual(1500);
});

test('ST-14 announcements and focus: toast is live, focus is not lost after advancing', async ({
  page
}, info) => {
  await signIn(page);
  const live = await page.locator('.toastwrap').getAttribute('aria-live');
  const banner = page.getByTestId('reconnecting');
  await page.getByRole('button', { name: 'Drop connection' }).click();
  const bannerRole = await banner.getAttribute('role');
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(banner).toBeHidden(); // while reconnecting nothing is saved, and it says so
  // Keyboard user (iPad with keyboard / Switch Control) advances an order
  await card(page, 'A010').getByTestId('advance').focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('count-new')).toHaveText('2');
  const focus = await page.evaluate(() => {
    const a = document.activeElement;
    return a && a !== document.body ? `${a.tagName} ${a.textContent?.trim().slice(0, 30)}` : 'BODY';
  });
  metric(
    info,
    'ST-14 a11y announcements/focus',
    { toastAriaLive: live, reconnectBannerRole: bannerRole, focusAfterAdvance: focus },
    live === 'polite' && bannerRole === 'alert' && focus !== 'BODY'
  );
  expect(live).toBe('polite');
  expect(bannerRole).toBe('alert'); // urgent: orders are not arriving
  expect(focus, 'focus dropped to <body> after the card left the tab').not.toBe('BODY');
});
