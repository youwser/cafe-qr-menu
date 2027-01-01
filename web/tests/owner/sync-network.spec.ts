import { devices, type BrowserContext, type Page } from '@playwright/test';
import {
  DEMO_DB_KEY,
  card,
  editDbSilently,
  expect,
  guardCsp,
  readDb,
  signIn,
  test
} from './helpers.ts';

// S12 (two signed-in devices stay in sync), E7 (hotspot drops), E8 (iPad asleep 30 min)
// on the DEMO build. The demo's "server" is the browser's localStorage, so:
//   - S12 bridges two separate browser contexts through a relay in the test runner
//     (a write in one device is pushed to the other as a change event), i.e. a stand-in
//     for Supabase Realtime between two devices;
//   - E7 drops both the device network (context.setOffline) and the live connection
//     (demo "Drop connection": events are missed until "Reconnect");
//   - E8 freezes the app's timers like iOS does in the background (only the clock jumps),
//     and changes the data without any event (a dead socket), then brings the page back.

/** Relay demo-db writes between contexts (each context = one device). */
async function bridge(contexts: BrowserContext[]) {
  const pages = () => contexts.flatMap((c) => c.pages());
  for (const ctx of contexts) {
    await ctx.exposeBinding('__t2push', async ({ page }, value: string) => {
      for (const p of pages()) {
        if (p === page || p.context() === page.context() || p.isClosed()) continue;
        await p
          .evaluate(
            (v) => (window as unknown as { __t2apply: (v: string) => void }).__t2apply(v),
            value
          )
          .catch(() => {});
      }
    });
    await ctx.addInitScript((key) => {
      const set = Storage.prototype.setItem;
      const w = window as unknown as {
        __t2push: (v: string) => void;
        __t2apply: (v: string) => void;
      };
      // The demo db re-saves its whole state on every read; relay real changes only,
      // or a device's stale no-op save would overwrite the other device's newer write.
      Storage.prototype.setItem = function (this: Storage, k: string, v: string) {
        const changed = this === localStorage && k === key && localStorage.getItem(k) !== v;
        set.call(this, k, v);
        if (changed) void w.__t2push(v);
      };
      w.__t2apply = (v: string) => {
        set.call(localStorage, key, v);
        window.dispatchEvent(new StorageEvent('storage', { key, newValue: v }));
      };
    }, DEMO_DB_KEY);
  }
}

test('S12 iPad + phone signed in at once stay in sync', async ({ page, context, browser }) => {
  const phone = await browser.newContext({
    ...devices['iPhone 13'],
    baseURL: test.info().project.use.baseURL
  });
  const violations: never[] = [];
  await guardCsp(phone, violations);
  await bridge([context, phone]);

  await signIn(page);
  // the phone starts from the same server state
  const state = await page.evaluate((k) => localStorage.getItem(k)!, DEMO_DB_KEY);
  await phone.addInitScript(
    ([k, v]) => {
      if (!localStorage.getItem(k)) localStorage.setItem(k, v);
    },
    [DEMO_DB_KEY, state] as const
  );
  const p2 = await phone.newPage();
  await signIn(p2);
  await expect(p2.getByTestId('count-new')).toHaveText('3');

  // iPad advances -> phone follows
  await card(page, 'A010').getByTestId('advance').click();
  await expect(p2.getByTestId('count-new')).toHaveText('2', { timeout: 3000 });
  await p2.getByTestId('tab-preparing').click();
  await expect(card(p2, 'A010').getByTestId('advance')).toHaveText('Mark ready');

  // phone creates a cash order -> iPad shows it with the next number
  await p2.getByTestId('tab-new').click();
  await p2.getByTestId('new-cash-order').click();
  await p2.getByTestId('cash-sheet').locator('[data-item-id="croissant"]').click();
  await p2.getByTestId('cash-create').click();
  await expect(p2.getByTestId('toast')).toContainText('#A013 created');
  await expect(card(page, 'A013')).toBeVisible({ timeout: 3000 });

  // iPad cancels A012 -> gone from the phone's New, in its Done
  await card(page, 'A012').getByTestId('card-more').click(); // Cancel lives in More (Q14)
  await card(page, 'A012').getByRole('button', { name: 'Cancel order' }).click();
  await page
    .getByRole('dialog', { name: 'Cancel A012?' })
    .getByRole('button', { name: 'Cancel order' })
    .click();
  await expect(card(p2, 'A012')).toHaveCount(0, { timeout: 3000 });
  await p2.getByTestId('tab-done').click();
  await expect(card(p2, 'A012')).toContainText('Cancelled');

  // both devices hold the same data
  expect(await readDb(p2)).toEqual(await readDb(page));
  expect(violations).toEqual([]);
  await phone.close();
});

// ---- E7 -------------------------------------------------------------------------------

async function countOsc(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __osc: number };
    w.__osc = 0;
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function (this: AudioContext) {
      w.__osc++;
      return create.call(this);
    };
  });
}
const osc = (page: Page) => page.evaluate(() => (window as unknown as { __osc: number }).__osc);

for (const [label, ms] of [
  ['5 s', 5_000],
  ['1 min', 60_000],
  ['10 min', 600_000]
] as const) {
  test(`E7 hotspot drops for ${label}: banner, then every missed order appears once`, async ({
    page,
    context
  }) => {
    await page.clock.install();
    await signIn(page);
    await context.setOffline(true);
    await page.getByRole('button', { name: 'Drop connection' }).click();
    await expect(page.getByTestId('reconnecting')).toBeVisible({ timeout: 1000 });
    await expect(page.getByTestId('conn-state')).toHaveText('Offline');

    // two customers pay while the iPad is cut off (events missed)
    await page.getByRole('button', { name: 'Simulate online order' }).click();
    await page.getByRole('button', { name: 'Simulate online order' }).click();
    await page.clock.fastForward(ms);
    await expect(page.getByTestId('reconnecting')).toBeVisible();

    await context.setOffline(false);
    const t0 = Date.now();
    await page.getByRole('button', { name: 'Reconnect' }).click();
    await expect(card(page, 'A013')).toBeVisible({ timeout: 2000 });
    await expect(card(page, 'A014')).toBeVisible({ timeout: 2000 });
    await expect(page.getByTestId('reconnecting')).toHaveCount(0, { timeout: 5000 });
    expect(Date.now() - t0).toBeLessThan(5000);
    await expect(page.getByTestId('conn-state')).toHaveText('Live');
    await expect(page.getByTestId('count-new')).toHaveText('5');
    await expect(page.getByTestId('order-card')).toHaveCount(5);
  });
}

test('E7 hotspot drops while an order is arriving: shown once, one chime', async ({
  page,
  context
}) => {
  await countOsc(page);
  await signIn(page, { shift: 'keep' });
  await page.getByTestId('shift-prompt-start').click();
  await expect(page.getByTestId('shift-on')).toBeVisible();
  const before = await osc(page);

  // the order event and the drop happen in the same instant
  await page.evaluate(() => {
    const btn = (name: string) =>
      [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
    btn('Simulate online order').click();
    btn('Drop connection').click();
  });
  await context.setOffline(true);
  await expect(page.getByTestId('reconnecting')).toBeVisible({ timeout: 1000 });
  await page.waitForTimeout(1000);
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Reconnect' }).click();
  await expect(page.getByTestId('reconnecting')).toHaveCount(0, { timeout: 5000 });
  await expect(card(page, 'A013')).toHaveCount(1);
  await expect(page.getByTestId('count-new')).toHaveText('4');
  await page.waitForTimeout(500);
  expect((await osc(page)) - before, 'one chime (2 notes) for one order').toBe(2);
});

// ---- E8 -------------------------------------------------------------------------------

async function setVisible(page: Page, visible: boolean) {
  await page.evaluate((v) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (v ? 'visible' : 'hidden')
    });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => !v });
    document.dispatchEvent(new Event('visibilitychange'));
  }, visible);
}

test('E8 iPad asleep / app in background for 30 min → reopening shows the true board', async ({
  page
}) => {
  await countOsc(page);
  await page.addInitScript(() => {
    const w = window as unknown as { __wake: number };
    w.__wake = 0;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async () => {
          w.__wake++;
          // iOS drops the lock when the page is hidden
          const s = { released: false, release: async () => void (s.released = true) };
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') s.released = true;
          });
          return s;
        }
      }
    });
  });
  await page.clock.install();
  await signIn(page, { shift: 'keep' });
  await page.getByTestId('shift-prompt-start').click();
  await expect(page.getByTestId('shift-on')).toBeVisible();
  const osc0 = await osc(page);
  const clockBefore = await page.locator('.clock').innerText();

  await setVisible(page, false);
  // While asleep (no events reach the iPad): A010 was collected on another device and a
  // new customer paid online.
  const now = await page.evaluate(() => Date.now());
  await editDbSilently(
    page,
    `const a10 = db.orders.find((o) => o.order_no === 'A010');
     a10.status = 'collected';
     const src = db.orders.find((o) => o.order_no === 'A012');
     const at = new Date(${now} + 29 * 60000).toISOString();
     db.counters[src.business_date] += 1;
     db.orders.push({ ...structuredClone(src), id: 'missed-1', order_no: 'A013',
       pickup_name: 'Missed while asleep', paid_at: at, created_at: at, status_updated_at: at,
       public_token: 'e'.repeat(48), status: 'received' });`
  );
  // timers are frozen in the background: only the wall clock moves
  await page.clock.setSystemTime(now + 30 * 60_000);
  await expect(card(page, 'A010')).toBeVisible(); // still the stale board

  await setVisible(page, true);
  await expect(card(page, 'A010')).toHaveCount(0, { timeout: 2000 });
  await expect(card(page, 'A013')).toContainText('Missed while asleep', { timeout: 2000 });
  await expect(page.getByTestId('count-new')).toHaveText('3'); // A011, A012, A013
  await expect(page.locator('.clock')).not.toHaveText(clockBefore); // clock caught up
  await expect.poll(() => osc(page)).toBe(osc0 + 2); // chime for the missed order
  expect(
    await page.evaluate(() => (window as unknown as { __wake: number }).__wake),
    'wake lock requested again'
  ).toBe(2);
  await page.getByTestId('tab-done').click();
  await expect(card(page, 'A010')).toContainText('Collected');
});
