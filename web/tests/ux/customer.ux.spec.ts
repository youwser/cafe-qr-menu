import { expect, test, type Page } from '@playwright/test';
import { gzipSync } from 'node:zlib';
import { fakeBackend, MOCK_REF, priceKeysIn, RETURN_REF, TOKEN } from './fixtures.ts';
import {
  contrastIssues,
  horizontalOverflow,
  installVitals,
  metric,
  PROFILES,
  shot,
  smallTargets,
  throttle,
  timeUntil,
  vitals
} from './helpers.ts';

// Customer phone app (docs/ux-test-plan.md, IDs CU-x). Runs against a production build
// whose API host is fake; tests/ux/fixtures.ts answers every Supabase call.
//
// test.fixme = requirement written and ready, but the customer app (menu sheet, cart,
// checkout) is still being built on feat/customer-app. Remove .fixme when it lands; the
// selectors use the en.ts strings and roles, not implementation details.
const WIP = 'needs the customer app (in progress on feat/customer-app)';

/** Selector for "a menu item name is on screen" that works for the placeholder and the real UI. */
const MENU_VISIBLE = `[...document.querySelectorAll('main *')].some(e => e.childElementCount === 0 && e.textContent.trim() === 'Kopi Peng' && e.getBoundingClientRect().height > 0)`;
const STATUS_PAGE = `/order/${TOKEN}`;

// ---- speed ------------------------------------------------------------------------------
for (const profile of ['fast-4g', 'slow-4g'] as const) {
  const limits = profile === 'fast-4g' ? { lcp: 2500, menu: 3000 } : { lcp: 4000, menu: 5000 };
  test(`CU-1 first load after QR scan on ${profile}: LCP ≤ ${limits.lcp} ms, menu ≤ ${limits.menu} ms, CLS ≤ 0.1`, async ({
    page
  }, info) => {
    // Route-fulfilled API responses bypass CDP throttling: add a round trip + server time.
    await fakeBackend(page, { latencyMs: Math.round(PROFILES[profile].latency * 2 + 80) });
    await installVitals(page);
    await throttle(page, profile);
    await page.goto('/');
    const menuMs = await timeUntil(page, MENU_VISIBLE);
    await page.waitForTimeout(500);
    const v = await vitals(page);
    metric(
      info,
      `CU-1 first load ${profile}`,
      { lcpMs: Math.round(v.lcp), menuVisibleMs: Math.round(menuMs), cls: v.cls, shifts: v.shifts },
      v.lcp <= limits.lcp && menuMs <= limits.menu && v.cls <= 0.1
    );
    await shot(page, info, `menu-${profile}`);
    expect(v.lcp).toBeLessThanOrEqual(limits.lcp);
    expect(menuMs).toBeLessThanOrEqual(limits.menu);
    expect(v.cls, v.shifts.join('\n')).toBeLessThanOrEqual(0.1);
  });
}

test('CU-2 transfer budget for the menu: JS ≤ 100 KB gz, CSS ≤ 20 KB gz, ≤ 25 requests, no supabase-js', async ({
  page
}, info) => {
  await fakeBackend(page);
  const bodies: { url: string; type: string; gz: number; raw: number }[] = [];
  page.on('response', async (r) => {
    const type = r.request().resourceType();
    if (!['script', 'stylesheet', 'document'].includes(type)) return;
    const body = await r.body().catch(() => Buffer.alloc(0));
    bodies.push({ url: r.url(), type, gz: gzipSync(body).length, raw: body.length });
    if (type === 'script' && /RealtimeClient|GoTrueClient|PostgrestClient/.test(body.toString()))
      bodies.push({ url: `SUPABASE-JS in ${r.url()}`, type: 'supabase', gz: 0, raw: 0 });
  });
  let requests = 0;
  page.on('request', () => requests++);
  await page.goto('/');
  await page.waitForFunction(MENU_VISIBLE);
  await page.waitForLoadState('networkidle');
  const kb = (t: string) =>
    Math.round(bodies.filter((b) => b.type === t).reduce((n, b) => n + b.gz, 0) / 102.4) / 10;
  const res = {
    jsKbGz: kb('script'),
    cssKbGz: kb('stylesheet'),
    htmlKbGz: kb('document'),
    requests,
    supabaseJs: bodies.filter((b) => b.type === 'supabase').map((b) => b.url)
  };
  metric(
    info,
    'CU-2 transfer budget',
    res,
    res.jsKbGz <= 100 && res.cssKbGz <= 20 && requests <= 25 && !res.supabaseJs.length
  );
  expect(res.jsKbGz).toBeLessThanOrEqual(100);
  expect(res.cssKbGz).toBeLessThanOrEqual(20);
  expect(requests).toBeLessThanOrEqual(25);
  expect(res.supabaseJs).toEqual([]);
});

test('CU-3 status changes appear ≤ 6 s after the server changes; polling stops when collected', async ({
  page
}, info) => {
  const b = await fakeBackend(page, { status: 'received' });
  await page.goto(STATUS_PAGE);
  await expect(page.getByText('A007', { exact: true })).toBeVisible();
  const status = page.locator('main [aria-live]');
  await expect(status).toContainText('Received');
  const delays: number[] = [];
  for (const [s, label] of [
    ['preparing', 'Preparing'],
    ['ready', 'Ready'],
    ['collected', 'Collected']
  ] as const) {
    await page.waitForTimeout(1200); // change at a random-ish point in the poll cycle
    b.status = s;
    const t = Date.now();
    await expect(status).toContainText(label, { timeout: 7000 });
    delays.push(Date.now() - t);
  }
  await shot(page, info, 'status-collected');
  const callsAtEnd = b.statusCalls.length;
  await page.waitForTimeout(11_000);
  const extraCalls = b.statusCalls.length - callsAtEnd;
  metric(
    info,
    'CU-3 status latency',
    { delaysMs: delays, pollsAfterTerminal: extraCalls },
    Math.max(...delays) <= 6000 && extraCalls === 0
  );
  expect(Math.max(...delays)).toBeLessThanOrEqual(6000);
  expect(extraCalls).toBe(0);
});

test.fixme(
  'CU-4 returning from the TNG/bank app: status refreshes ≤ 1 s after the page is visible again',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page }, info) => {
    // Needs a visibilitychange/pageshow refetch on /order/[token].
    const b = await fakeBackend(page, { status: 'awaiting_payment' });
    await page.goto(STATUS_PAGE);
    await expect(page.locator('main [aria-live]')).toContainText('Waiting for payment');
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    b.status = 'received';
    await page.waitForTimeout(1500);
    const t = Date.now();
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    });
    await expect(page.locator('main [aria-live]')).toContainText('Received', { timeout: 1000 });
    metric(info, 'CU-4 return from payment app', { ms: Date.now() - t }, true);
  }
);

// ---- clarity: every state has a clear message --------------------------------------
for (const [status, text] of [
  ['expired', 'If money was taken, it will still be honoured or refunded'],
  ['cancelled', 'If money was taken, it will be refunded. Show this screen at the truck'],
  ['awaiting_payment', 'Waiting for the payment confirmation']
] as const) {
  test(`CU-5 status "${status}" explains what happened and what to do`, async ({ page }, info) => {
    await fakeBackend(page, { status });
    await page.goto(STATUS_PAGE);
    await expect(page.locator('main [aria-live]')).toContainText(text);
    await shot(page, info, `status-${status}`);
  });
}

test('CU-5 unknown order link says so', async ({ page }) => {
  await fakeBackend(page);
  await page.goto(`/order/${'c'.repeat(47)}`);
  await expect(page.getByTestId('order-not-found')).toContainText('could not find this order');
});

test('CU-6 menu fails to load (no signal): clear message, Try again recovers', async ({
  page
}, info) => {
  const b = await fakeBackend(page, { menuFails: true });
  await page.goto('/');
  await expect(page.getByText('Could not load the menu. Check your connection')).toBeVisible();
  await shot(page, info, 'menu-load-error');
  b.menuFails = false;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => page.evaluate(MENU_VISIBLE)).toBe(true);
});

test('CU-7 online ordering paused: told before choosing anything', async ({ page }, info) => {
  await fakeBackend(page, { paused: true });
  await page.goto('/');
  await expect(
    page.getByText('Not taking online orders right now · order at the truck')
  ).toBeVisible();
  await shot(page, info, 'menu-paused');
});

test.fixme(
  'CU-7b paused: no way to reach payment; sold-out items cannot be added',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page }) => {
    const b = await fakeBackend(page, { paused: true });
    await page.goto('/');
    await expect(page.getByRole('button', { name: /Almond Croissant/ })).toBeDisabled();
    await page.getByRole('button', { name: /Butter Croissant/ }).click();
    await expect(page.getByRole('button', { name: /^Add/ })).toBeDisabled();
    expect(b.createOrderBodies).toEqual([]);
  }
);

test.fixme(
  'CU-8 network lost on the status page: says so within 15 s, recovers by itself',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page, context }) => {
    // The status page has no offline/"reconnecting" message yet.
    const b = await fakeBackend(page, { status: 'preparing' });
    await page.goto(STATUS_PAGE);
    await context.setOffline(true);
    await expect(page.getByRole('status').filter({ hasText: /connection|offline/i })).toBeVisible({
      timeout: 15_000
    });
    b.status = 'ready';
    await context.setOffline(false);
    await expect(page.locator('main [aria-live]')).toContainText('Ready', { timeout: 6000 });
  }
);

// ---- effort: the order flow ---------------------------------------------------------
async function addItem(page: Page, name: string, choose: string[] = []): Promise<number> {
  let taps = 1;
  await page
    .getByRole('button', { name: new RegExp(name) })
    .first()
    .click();
  for (const c of choose) {
    await page.getByRole('radio', { name: new RegExp(`^${c}`) }).check();
    taps++;
  }
  const add = page.getByRole('button', { name: /^Add/ });
  if (await add.isVisible().catch(() => false)) {
    await add.click();
    taps++;
  }
  return taps;
}

async function checkout(page: Page): Promise<number> {
  let taps = 0;
  await page
    .getByRole('link', { name: /View order/ })
    .or(page.getByRole('button', { name: /View order/ }))
    .click();
  taps++;
  await page.getByLabel(/Name for pickup/).fill('Aisyah');
  taps++; // focus the field (typing not counted)
  const tng = page.getByRole('radio', { name: /Touch 'n Go/ });
  if (!(await tng.isChecked())) {
    await tng.check();
    taps++;
  }
  await page.getByRole('button', { name: /^Pay RM/ }).click();
  taps++;
  return taps;
}

test.fixme(
  'CU-9 one iced latte: ≤ 6 taps from menu to the payment page; no prices sent',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page }, info) => {
    const b = await fakeBackend(page);
    await page.goto('/');
    const taps = (await addItem(page, 'Latte', ['Iced'])) + (await checkout(page));
    await expect(page).toHaveURL(new RegExp(`/pay/mock/${MOCK_REF}`));
    metric(info, 'CU-9 taps 1 drink', { taps }, taps <= 6);
    expect(taps).toBeLessThanOrEqual(6);
    expect(priceKeysIn(b.createOrderBodies[0])).toEqual([]);
  }
);

test.fixme(
  'CU-10 three items (2 drinks + pastry): ≤ 10 taps to the payment page; total shown before paying',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page }, info) => {
    await fakeBackend(page);
    await page.goto('/');
    let taps = await addItem(page, 'Latte', ['Iced']);
    taps += await addItem(page, 'Kopi Peng');
    taps += await addItem(page, 'Butter Croissant');
    await page
      .getByRole('link', { name: /View order/ })
      .or(page.getByRole('button', { name: /View order/ }))
      .click();
    // Total and the Pay button with the amount are visible without scrolling (360×640 too)
    await expect(page.getByRole('button', { name: /^Pay RM 27\.50/ })).toBeInViewport();
    await shot(page, info, 'cart-3-items');
    taps += 1;
    await page.getByLabel(/Name for pickup/).fill('Aisyah');
    taps += 1;
    await page.getByRole('button', { name: /^Pay RM/ }).click();
    taps += 1;
    metric(info, 'CU-10 taps 3 items', { taps }, taps <= 10);
    expect(taps).toBeLessThanOrEqual(10);
  }
);

test.fixme(
  'CU-11 double-tap on Pay creates exactly one order',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page }) => {
    const b = await fakeBackend(page, { latencyMs: 600 });
    await page.goto('/');
    await addItem(page, 'Butter Croissant');
    await page.getByRole('link', { name: /View order/ }).click();
    await page.getByLabel(/Name for pickup/).fill('Aisyah');
    await page.getByRole('button', { name: /^Pay RM/ }).dblclick();
    await page.waitForTimeout(1500);
    expect(b.createOrderBodies.length).toBe(1);
  }
);

test.fixme(
  'CU-12 cart survives refresh and Back; Back from the status page never re-opens payment',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page }) => {
    await fakeBackend(page);
    await page.goto('/');
    await addItem(page, 'Butter Croissant');
    await page.reload();
    await expect(page.getByRole('link', { name: /View order/ })).toContainText('1');
    await page.getByRole('link', { name: /View order/ }).click();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('link', { name: /View order/ })).toContainText('1');
    await page.getByRole('link', { name: /View order/ }).click();
    await page.getByLabel(/Name for pickup/).fill('Aisyah');
    await page.getByRole('button', { name: /^Pay RM/ }).click();
    await page.getByRole('button', { name: 'Simulate successful payment' }).click();
    await expect(page).toHaveURL(new RegExp(STATUS_PAGE));
    await page.goBack();
    await expect(page).not.toHaveURL(/\/pay\//);
  }
);

test.fixme(
  'CU-13 missing pickup name: says what to do, focuses the field, no request sent',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page }) => {
    const b = await fakeBackend(page);
    await page.goto('/');
    await addItem(page, 'Butter Croissant');
    await page.getByRole('link', { name: /View order/ }).click();
    await page.getByRole('button', { name: /^Pay RM/ }).click();
    await expect(page.getByText('Please enter a name so we can call you.')).toBeVisible();
    await expect(page.getByLabel(/Name for pickup/)).toBeFocused();
    expect(b.createOrderBodies).toEqual([]);
  }
);

test.fixme(
  'CU-14 payment failed: clear message and a one-tap way to try again (cart kept)',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page }) => {
    // Needs a failed-payment state on the status page / cart.
    await fakeBackend(page);
    await page.goto('/');
    await addItem(page, 'Butter Croissant');
    await checkout(page);
    await page.getByRole('button', { name: 'Simulate failed payment' }).click();
    await expect(page.getByText(/payment (failed|did not go through)/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /try again|pay again/i })).toBeVisible();
  }
);

test.fixme(
  'CU-15 adding to the order is announced to screen readers',
  { annotation: { type: 'fixme', description: WIP } },
  async ({ page }) => {
    await fakeBackend(page);
    await page.goto('/');
    await addItem(page, 'Butter Croissant');
    await expect(page.locator('main [aria-live]').filter({ hasText: /1 item/ })).toHaveCount(1);
  }
);

// ---- robustness / small screens / a11y on what exists now ---------------------------
test('CU-16 mock payment page: double-tap sends one payment', async ({ page }) => {
  const b = await fakeBackend(page, { status: 'awaiting_payment', latencyMs: 400 });
  await page.goto(`/pay/mock/${MOCK_REF}`);
  await page.getByRole('button', { name: 'Simulate successful payment' }).dblclick();
  // RT-04: the gateway returns to /r/<return ref>; this browser placed no order, so it
  // stays on the minimal return page (the phone that ordered goes on to /order/<token>)
  await expect(page).toHaveURL(new RegExp(`/r/${RETURN_REF}$`));
  await expect(page.getByTestId('return-status')).toBeVisible();
  expect(b.mockPayPosts).toBe(1);
});

for (const [name, path] of [
  ['menu', '/'],
  ['status', STATUS_PAGE],
  ['mock pay', `/pay/mock/${MOCK_REF}`]
] as const) {
  // The placeholder menu dims sold-out rows with opacity .45 (2.3:1, fails AA). The
  // customer app replaces that page (feat/customer-app): un-fixme when it lands.
  const run = name === 'menu' ? test.fixme : test;
  run(
    `CU-17 ${name} page: no sideways scroll, targets ≥ 44 px, contrast AA, no zoom lock, inputs ≥ 16 px`,
    async ({ page }, info) => {
      await fakeBackend(page, { status: 'preparing' });
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(300);
      const overflow = await horizontalOverflow(page);
      const small = await smallTargets(page, 44, 'main');
      const contrast = await contrastIssues(page, 'main');
      const viewport = await page.locator('meta[name=viewport]').getAttribute('content');
      const smallInputs = await page.evaluate(() =>
        [...document.querySelectorAll('input, textarea, select')]
          .filter((e) => parseFloat(getComputedStyle(e).fontSize) < 16)
          .map((e) => e.outerHTML.slice(0, 60))
      );
      await shot(page, info, `${name}-page`);
      const res = { overflow, small, contrast, viewport, smallInputs };
      metric(
        info,
        `CU-17 ${name}`,
        res,
        overflow <= 0 && !small.length && !contrast.length && !smallInputs.length
      );
      expect(overflow).toBeLessThanOrEqual(0);
      expect(small).toEqual([]);
      expect(contrast).toEqual([]);
      expect(viewport).not.toMatch(/maximum-scale|user-scalable=no/);
      expect(smallInputs).toEqual([]);
    }
  );
}

test('CU-18 200% text (Safari page zoom): menu and status still readable, no sideways scroll', async ({
  page
}, info) => {
  await fakeBackend(page, { status: 'ready' });
  const vp = page.viewportSize()!;
  // 200% zoom = half the CSS viewport. WCAG reflow floor is 320 CSS px; at 200% on a
  // 360–390 px phone we get 180–195 px, so require no overflow at max(320/2, w/2).
  await page.setViewportSize({
    width: Math.round(vp.width / 2),
    height: Math.round(vp.height / 2)
  });
  await page.goto('/');
  await page.waitForFunction(MENU_VISIBLE);
  const menuOverflow = await horizontalOverflow(page);
  await shot(page, info, 'menu-zoom-200');
  await page.goto(STATUS_PAGE);
  await expect(page.locator('main [aria-live]')).toContainText('Ready');
  const statusOverflow = await horizontalOverflow(page);
  await shot(page, info, 'status-zoom-200');
  metric(
    info,
    'CU-18 zoom 200%',
    { menuOverflow, statusOverflow },
    menuOverflow <= 0 && statusOverflow <= 0
  );
  expect(menuOverflow).toBeLessThanOrEqual(0);
  expect(statusOverflow).toBeLessThanOrEqual(0);
});

test('CU-19 landscape phone and reduced motion: no overflow, no running animations', async ({
  page
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fakeBackend(page, { status: 'preparing' });
  const vp = page.viewportSize()!;
  await page.setViewportSize({ width: vp.height, height: vp.width });
  await page.goto(STATUS_PAGE);
  await expect(page.locator('main [aria-live]')).toContainText('Preparing');
  const overflow = await horizontalOverflow(page);
  const anims = await page.evaluate(() => document.getAnimations().length);
  await shot(page, info, 'status-landscape');
  metric(
    info,
    'CU-19 landscape + reduced motion',
    { overflow, anims },
    overflow <= 0 && anims === 0
  );
  expect(overflow).toBeLessThanOrEqual(0);
  expect(anims).toBe(0);
});

test('CU-20 status token never leaks: no-referrer policy on the status page', async ({ page }) => {
  await fakeBackend(page);
  const resp = await page.goto(STATUS_PAGE);
  expect(resp?.headers()['referrer-policy']).toBe('no-referrer');
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute('content', 'no-referrer');
});

// ---- the other languages: one more chunk, still inside the budgets ------------------------
for (const lang of ['ms', 'zh'] as const) {
  test(`CU-21 menu in ${lang} on slow 4G: LCP ≤ 4000 ms, JS ≤ 100 KB gz, CSS ≤ 20 KB gz, ≤ 25 requests`, async ({
    page
  }, info) => {
    await fakeBackend(page, { latencyMs: Math.round(PROFILES['slow-4g'].latency * 2 + 80) });
    await page.addInitScript((l) => localStorage.setItem('kopi-lang', l), lang);
    const bodies: { type: string; gz: number }[] = [];
    let requests = 0;
    page.on('request', () => requests++);
    page.on('response', async (r) => {
      const type = r.request().resourceType();
      if (!['script', 'stylesheet'].includes(type)) return;
      bodies.push({ type, gz: gzipSync(await r.body().catch(() => Buffer.alloc(0))).length });
    });
    await installVitals(page);
    await throttle(page, 'slow-4g');
    await page.goto('/');
    await page.waitForFunction(MENU_VISIBLE);
    await page.waitForLoadState('networkidle');
    const v = await vitals(page);
    const kb = (t: string) =>
      Math.round(bodies.filter((b) => b.type === t).reduce((n, b) => n + b.gz, 0) / 102.4) / 10;
    const res = {
      lcpMs: Math.round(v.lcp),
      jsKbGz: kb('script'),
      cssKbGz: kb('stylesheet'),
      requests,
      cls: v.cls
    };
    const ok = res.lcpMs <= 4000 && res.jsKbGz <= 100 && res.cssKbGz <= 20 && requests <= 25;
    metric(info, `CU-21 ${lang} budgets`, res, ok && res.cls <= 0.1);
    await expect(page.locator('html')).toHaveAttribute('lang', lang === 'zh' ? 'zh-Hans' : 'ms');
    expect(res.lcpMs).toBeLessThanOrEqual(4000);
    expect(res.jsKbGz).toBeLessThanOrEqual(100);
    expect(res.cssKbGz).toBeLessThanOrEqual(20);
    expect(requests).toBeLessThanOrEqual(25);
    expect(res.cls, v.shifts.join('\n')).toBeLessThanOrEqual(0.1);
  });
}
