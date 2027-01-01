import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
  card,
  editDbSilently,
  expect,
  readDb,
  senOf,
  signIn,
  test,
  type DemoDbShape,
  type DemoOrderRow
} from './helpers.ts';

// Owner flows S1–S11 (test plan, section 3) on the DEMO build, iPad landscape + portrait.
// Seed (today): A001..A012; New = A010 Hafiz (TNG), A011 Walk-in (unpaid cash),
// A012 Siti; one cancelled order; Almond Croissant sold out. New orders start at A013.

/** Stub the Screen Wake Lock and count Web Audio oscillators (the chime = 2 notes). */
async function instrumentShift(page: Page) {
  await page.addInitScript(() => {
    const probe = { wake: [] as string[], released: 0, osc: 0 };
    (window as unknown as { __t2: typeof probe }).__t2 = probe;
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: {
        request: async (type: string) => {
          probe.wake.push(type);
          const s = Object.assign(new EventTarget(), {
            type,
            released: false,
            release: async () => {
              if (!s.released) probe.released++;
              s.released = true;
            }
          });
          return s;
        }
      }
    });
    const proto = AudioContext.prototype;
    const create = proto.createOscillator;
    proto.createOscillator = function (this: AudioContext) {
      probe.osc++;
      return create.call(this);
    };
  });
}
/** The page's (possibly fake) clock. */
const pageNow = (page: Page) => page.evaluate(() => Date.now());
const probe = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __t2: { wake: string[]; released: number; osc: number } }).__t2
  );

test('S1 sign in → Start shift → sound on, screen kept awake → sign out ends the shift', async ({
  page
}) => {
  await instrumentShift(page);
  await signIn(page, { shift: 'keep' });
  const prompt = page.getByRole('dialog', { name: 'Start your shift' });
  await prompt.getByTestId('shift-prompt-start').click();
  await expect(prompt).toBeHidden();
  await expect(page.getByTestId('shift-on')).toHaveText('Shift on');
  await expect(page.getByTestId('shift-warning')).toHaveCount(0); // sound + wake lock OK
  let p = await probe(page);
  expect(p.wake).toEqual(['screen']);
  expect(p.osc, 'start chime (2 notes)').toBe(2);

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/staff\/login/);
  await expect(page.getByTestId('order-card')).toHaveCount(0);
  p = await probe(page);
  expect(p.released, 'wake lock released on sign-out').toBe(1);

  // Next owner sign-in starts a fresh shift (prompt again, no stale "Shift on").
  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(prompt).toBeVisible();
  await expect(page.getByTestId('start-shift')).toBeVisible();

  // And a reload after sign-out stays signed out.
  await page.getByRole('button', { name: 'Not now' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  // let the (async) sign-out finish before reloading; reloading mid-way was a test race
  await expect(page).toHaveURL(/\/staff\/login/);
  await page.reload();
  await expect(page).toHaveURL(/\/staff\/login/);
});

test('S2 session expires mid-shift → sign-in page with a message → back to the same board', async ({
  page
}) => {
  await signIn(page);
  await card(page, 'A010').getByTestId('advance').click(); // work done before expiry
  await expect(page.getByTestId('toast')).toContainText('#A010 moved to Preparing');
  const before = await readDb(page);

  await page.getByRole('button', { name: 'Expire session' }).click();
  await expect(page).toHaveURL(/\/staff\/login\?next=%2Fstaff$/);
  await expect(page.getByRole('alert')).toHaveText('Your session ended. Please sign in again.');
  await expect(page.getByTestId('order-card')).toHaveCount(0); // nothing shown signed out

  await page.getByLabel('Email').fill('owner@demo.test');
  await page.getByLabel('Password').fill('demo');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/staff$/);
  // "Not now" from earlier today is remembered (qc2 #12): no prompt after an expiry
  await expect(page.getByTestId('conn-state')).toHaveAttribute('data-state', 'live');
  await expect(page.getByRole('dialog', { name: 'Start your shift' })).toBeHidden();
  await expect(page.getByTestId('start-shift')).toBeVisible();
  // nothing lost: same orders, A010 still preparing
  expect((await readDb(page)).orders).toEqual(before.orders);
  await page.getByTestId('tab-preparing').click();
  await expect(card(page, 'A010')).toBeVisible();
  // (wrong password: see owner-auth.prod.spec.ts — the demo accepts any password)
});

test('S3 new online order: chime + New tag within 2 s → Start preparing → Mark ready → Collected', async ({
  page
}) => {
  await instrumentShift(page);
  await signIn(page, { shift: 'keep' });
  await page.getByTestId('shift-prompt-start').click();
  await expect(page.getByTestId('shift-on')).toBeVisible();
  const osc0 = (await probe(page)).osc;

  const t0 = Date.now();
  await page.getByRole('button', { name: 'Simulate online order' }).click();
  const c = card(page, 'A013');
  await expect(c).toBeVisible({ timeout: 2000 });
  await expect(c.locator('.newtag')).toHaveText('New');
  await expect.poll(async () => (await probe(page)).osc, { timeout: 2000 }).toBe(osc0 + 2);
  expect(Date.now() - t0).toBeLessThan(2000);
  await expect(page.getByTestId('count-new')).toHaveText('4');

  await c.getByTestId('advance').click();
  await expect(page.getByTestId('toast')).toContainText('#A013 moved to Preparing');
  await page.getByTestId('tab-preparing').click();
  await expect(c.getByTestId('advance')).toHaveText('Mark ready');
  await c.getByTestId('advance').click();
  await page.getByTestId('tab-ready').click();
  await expect(c.getByTestId('advance')).toHaveText('Mark collected');
  await c.getByTestId('advance').click();
  await page.getByTestId('tab-done').click();
  await expect(c).toContainText('Collected');
  const row = (await readDb(page)).orders.find((o) => o.order_no === 'A013')!;
  expect(row.status).toBe('collected');
});

test('S4 undo every step within 60 s; an undo after 60 s is refused cleanly', async ({ page }) => {
  await page.clock.install();
  await signIn(page);
  const c = card(page, 'A010');
  const status = async () => (await readDb(page)).orders.find((o) => o.order_no === 'A010')!.status;

  // received -> preparing, undo
  await c.getByTestId('advance').click();
  await expect(page.getByTestId('toast')).toContainText('moved to Preparing');
  await page.getByTestId('tab-preparing').click();
  await c.getByTestId('card-undo').click();
  await expect(page.getByTestId('toast')).toContainText('#A010 moved back to Received');
  expect(await status()).toBe('received');

  // preparing -> ready, undo after 55 s (inside the server's 60 s window)
  await page.getByTestId('tab-new').click();
  await c.getByTestId('advance').click();
  await page.getByTestId('tab-preparing').click();
  await c.getByTestId('advance').click();
  await page.getByTestId('tab-ready').click();
  await page.clock.setSystemTime((await pageNow(page)) + 45_000); // clock only, no timers
  await c.getByTestId('card-undo').click();
  await expect(page.getByTestId('toast')).toContainText('#A010 moved back to Preparing');
  expect(await status()).toBe('preparing');

  // ready -> collected, undo from Done
  await page.getByTestId('tab-preparing').click();
  await c.getByTestId('advance').click();
  await page.getByTestId('tab-ready').click();
  await c.getByTestId('advance').click();
  await page.getByTestId('tab-done').click();
  await c.getByTestId('card-undo').click();
  await expect(page.getByTestId('toast')).toContainText('#A010 moved back to Ready');
  expect(await status()).toBe('ready');

  // After 60 s: the card's undo has gone (the UI drops it at 50 s) ...
  await page.getByTestId('tab-ready').click();
  await c.getByTestId('advance').click(); // -> collected
  await page.getByTestId('tab-done').click();
  await expect(c.getByTestId('card-undo')).toBeVisible();
  await page.clock.fastForward(61_000);
  await expect(c.getByTestId('card-undo')).toHaveCount(0);
  expect(await status()).toBe('collected');

  // ... and if the iPad's timers were frozen (asleep) the server still refuses it.
  await page.getByTestId('tab-new').click();
  const siti = card(page, 'A012');
  await siti.getByTestId('advance').click(); // -> preparing
  await page.getByTestId('tab-preparing').click();
  await expect(siti.getByTestId('card-undo')).toBeVisible();
  await page.clock.setSystemTime((await pageNow(page)) + 61_000); // time jumps, no timer fired
  await siti.getByTestId('card-undo').click();
  await expect(page.getByTestId('toast')).toContainText(
    'This order was already updated. The board has been refreshed.'
  );
  await expect(siti.getByTestId('advance')).toHaveText('Mark ready'); // still preparing
  expect((await readDb(page)).orders.find((o) => o.order_no === 'A012')!.status).toBe('preparing');
});

test('S5 cash order with options, cash received → numbered A013, paid, on the board', async ({
  page
}) => {
  await signIn(page);
  await page.getByTestId('new-cash-order').click();
  const sheet = page.getByTestId('cash-sheet');
  await sheet.getByTestId('cash-search').fill('latte');
  await sheet.locator('[data-item-id="latte"]').click();
  const panel = sheet.getByTestId('option-panel');
  await panel.getByRole('radio', { name: /^Iced/ }).check();
  await panel.getByRole('radio', { name: /^Large/ }).check();
  await panel.getByRole('checkbox', { name: /^Oat milk/ }).check();
  // 12.00 + iced 1.00 + large 2.00 + oat 2.00
  await expect(panel.getByTestId('opt-add')).toHaveText('Add to ticket · RM 17.00');
  await panel.getByTestId('opt-add').click();
  await sheet.getByTestId('cash-search').fill('');
  await sheet.locator('[data-item-id="croissant"]').click();
  await expect(sheet.getByTestId('cash-total')).toHaveText('RM 25.00');
  await expect(sheet.getByTestId('cash-received')).toBeChecked(); // default: cash in hand
  await sheet.getByTestId('cash-name').fill('Nurul');
  await sheet.getByTestId('cash-create').click();

  await expect(page.getByTestId('toast')).toContainText('#A013 created · RM 25.00');
  await expect(page.getByTestId('toast')).not.toContainText('Not paid');
  const c = card(page, 'A013');
  await expect(c.getByTestId('pay-badge')).toHaveText('Paid · Cash');
  await expect(c).toContainText('Iced · Large');
  await expect(c).toContainText('Oat milk');
  await expect(c.getByRole('button', { name: /Mark paid/ })).toHaveCount(0);
  await expect(page.getByTestId('count-new')).toHaveText('4');
  const row = (await readDb(page)).orders.find((o) => o.order_no === 'A013')!;
  expect(row).toMatchObject({
    payment_method: 'cash',
    status: 'received',
    total_sen: 2500,
    cash_pending: false,
    pickup_name: 'Nurul'
  });
});

test('S6 cash NOT received → Not paid badge + outstanding → Mark paid', async ({ page }) => {
  await signIn(page);
  await page.getByTestId('new-cash-order').click();
  const sheet = page.getByTestId('cash-sheet');
  await sheet.locator('[data-item-id="croissant"]').click();
  await sheet.getByTestId('cash-received').uncheck();
  await sheet.getByTestId('cash-create').click();
  await expect(page.getByTestId('toast')).toContainText('#A013 created · RM 8.00 · Not paid');
  const c = card(page, 'A013');
  await expect(c.getByTestId('pay-badge')).toHaveText('Not paid · Cash');

  // Sales shows it as outstanding (A011's RM is outstanding in the seed too)
  const outstanding = async () => {
    await page.getByRole('link', { name: 'Sales' }).click();
    const kpis = page.getByTestId('kpis');
    await expect(kpis).toBeVisible();
    const v = await kpis.locator(':scope > div', { hasText: 'Cash outstanding' }).innerText();
    await page.getByRole('link', { name: 'Orders' }).click();
    return senOf(v);
  };
  const owed = await outstanding();
  await c.getByRole('button', { name: 'Mark paid · RM 8.00' }).click();
  await page.getByRole('button', { name: 'Yes, I have RM 8.00' }).click();
  await expect(c.getByTestId('pay-badge')).toHaveText('Paid · Cash');
  expect(await outstanding()).toBe(owed - 800);
});

test('S7 cancel a paid order → confirm → Cancelled in Done; the customer sees it', async ({
  page,
  context
}) => {
  await signIn(page);
  const token = await page.evaluate(
    (key) =>
      (
        JSON.parse(localStorage.getItem(key)!) as {
          orders: { order_no: string; public_token: string }[];
        }
      ).orders.find((o) => o.order_no === 'A012')!.public_token,
    'kopi-demo-db-v1'
  );
  const customer = await context.newPage();
  await customer.goto(`/order/${token}`);
  await expect(customer.getByTestId('order-no')).toHaveText('A012');
  await expect(customer.getByTestId('status-line')).toContainText('Received');

  await page.bringToFront();
  await card(page, 'A012').getByTestId('card-more').click(); // Cancel lives in More (Q14)
  await card(page, 'A012').getByRole('button', { name: 'Cancel order' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cancel A012?' });
  await expect(dialog.getByTestId('cancel-text')).toContainText('Refund the RM 43.00');
  await dialog.getByRole('button', { name: 'Cancel order' }).click();
  await expect(page.getByTestId('toast')).toContainText('#A012 cancelled');
  await page.getByTestId('tab-done').click();
  await expect(card(page, 'A012')).toContainText('Cancelled');

  // customer's status page polls every 5 s
  await expect(customer.getByTestId('status-line')).toContainText('Cancelled', {
    timeout: 12_000
  });
});

test('S8 sold-out switch reaches an open customer menu without a reload', async ({
  page,
  context
}) => {
  await signIn(page);
  const customer = await context.newPage();
  await customer.goto('/');
  const latte = customer.locator('li[data-item-id="latte"]');
  await expect(latte.getByTestId('quick-add')).toBeEnabled();

  await page.bringToFront();
  await page.getByRole('link', { name: 'Menu' }).click();
  await page.getByTestId('soldout-latte').click();
  await expect(page.getByTestId('soldout-latte')).toHaveText('Sold out');

  // the customer comes back to the tab (focus / visibility): no reload
  await customer.bringToFront();
  await customer.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(latte).toContainText('Sold out');
  await expect(latte.getByTestId('quick-add')).toBeDisabled();
  expect(await customer.evaluate(() => performance.getEntriesByType('navigation').length)).toBe(1);

  // back on sale
  await page.bringToFront();
  await page.getByTestId('soldout-latte').click();
  await customer.bringToFront();
  await customer.waitForTimeout(1100); // resume refresh is throttled to 1 per second
  await customer.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(latte.getByTestId('quick-add')).toBeEnabled();
});

test('S9 pause online ordering → customer blocked; cash orders still work; resume', async ({
  page,
  context
}) => {
  await signIn(page);
  const customer = await context.newPage();
  await customer.goto('/');
  await customer.locator('li[data-item-id="croissant"]').getByTestId('quick-add').click();
  await customer.getByTestId('cart-bar').click();
  await customer.getByTestId('pickup-name').fill('Lim');

  await page.bringToFront();
  await page.getByRole('link', { name: 'Menu' }).click();
  await page.getByTestId('pause-switch').click();
  await page.getByRole('button', { name: 'Pause online orders' }).click();
  await expect(page.getByTestId('pause-panel')).toHaveAttribute('data-paused', 'true');

  // The customer taps Pay without having seen the change: refused, nothing created.
  await customer.bringToFront();
  const ordersBefore = (await readDb(page)).orders.length;
  await customer.getByTestId('pay').click();
  await expect(customer.getByTestId('paused-banner')).toContainText('Online ordering is paused');
  await expect(customer.getByTestId('pay')).toBeDisabled();
  await expect(customer).toHaveURL(/\/cart$/);
  expect((await readDb(page)).orders.length).toBe(ordersBefore);

  // Cash orders still work while paused.
  await page.bringToFront();
  await page.getByRole('link', { name: 'Orders' }).click();
  await page.getByTestId('new-cash-order').click();
  await page.getByTestId('cash-sheet').locator('[data-item-id="croissant"]').click();
  await page.getByTestId('cash-create').click();
  await expect(page.getByTestId('toast')).toContainText('#A013 created · RM 8.00');

  // Resume: the customer can pay without reloading.
  await page.getByRole('link', { name: 'Menu' }).click();
  await page.getByTestId('pause-switch').click();
  await expect(page.getByTestId('pause-panel')).toHaveAttribute('data-paused', 'false');
  await customer.bringToFront();
  await customer.waitForTimeout(1100);
  await customer.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(customer.getByTestId('pay')).toBeEnabled();
  await customer.getByTestId('pay').click();
  await expect(customer).toHaveURL(/\/pay\/mock\//);
});

// ---- S10 sales ------------------------------------------------------------------------

type Kpis = {
  gross: number;
  orders: number;
  outstanding: number;
  online: number;
  cash: number;
  tng: number;
  duitnow: number;
  cancelledN: number;
  cancelled: number;
};

async function readKpis(page: Page): Promise<Kpis> {
  await expect(page.getByTestId('kpi-sales')).toBeVisible();
  const legend = await page.locator('.legend').innerText();
  const minor = await page.locator('.minor').first().innerText();
  const online = /Online\s*(RM[\s\d,.]+)/.exec(legend)?.[1] ?? '';
  const cash = /Cash\s*(RM[\s\d,.]+)/.exec(legend)?.[1] ?? '';
  const tng = /TNG (RM [\d,.]+)/.exec(minor)?.[1] ?? '';
  const duitnow = /DuitNow (RM [\d,.]+)/.exec(minor)?.[1] ?? '';
  const canc = /Cancelled orders: (\d+) · (RM [\d,.]+)/.exec(minor);
  const outstanding = await page
    .getByTestId('kpis')
    .locator(':scope > div', { hasText: 'Cash outstanding' })
    .innerText();
  return {
    gross: senOf(await page.getByTestId('kpi-sales').innerText()),
    orders: Number(await page.getByTestId('kpi-orders').innerText()),
    outstanding: senOf(outstanding),
    online: senOf(online),
    cash: senOf(cash),
    tng: senOf(tng),
    duitnow: senOf(duitnow),
    cancelledN: canc ? Number(canc[1]) : 0,
    cancelled: canc ? senOf(canc[2]!) : 0
  };
}

/** Expected figures computed independently from the orders themselves. */
function expectedFor(db: DemoDbShape, date: string): Kpis {
  const day = db.orders.filter((o) => o.paid_at && o.business_date === date);
  const ok = day.filter((o) => o.status !== 'cancelled');
  const sum = (xs: DemoOrderRow[]) => xs.reduce((n, o) => n + o.total_sen, 0);
  const cancelled = day.filter((o) => o.status === 'cancelled');
  return {
    gross: sum(ok),
    orders: ok.length,
    outstanding: sum(ok.filter((o) => o.cash_pending)),
    online: sum(ok.filter((o) => o.payment_method !== 'cash')),
    cash: sum(ok.filter((o) => o.payment_method === 'cash')),
    tng: sum(ok.filter((o) => o.payment_method === 'tng')),
    duitnow: sum(ok.filter((o) => o.payment_method === 'duitnow')),
    cancelledN: cancelled.length,
    cancelled: sum(cancelled)
  };
}

/** RFC 4180 parser (quoted fields, doubled quotes, CRLF). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        f += '"';
        i++;
      } else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') {
      row.push(f);
      f = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(f);
      rows.push(row);
      row = [];
      f = '';
    } else f += ch;
  }
  if (f || row.length) rows.push([...row, f]);
  return rows;
}
/** "12.50" -> 1250 (string arithmetic, no floats). */
const csvSen = (s: string) => {
  const m = /^(\d+)\.(\d{2})$/.exec(s.replace(/,/g, ''));
  if (!m) throw new Error(`bad money cell "${s}"`);
  return Number(m[1]) * 100 + Number(m[2]);
};

test('S10 sales match the orders exactly; another date; CSV sums are correct', async ({ page }) => {
  await signIn(page);
  // Orders created in this test, one of each kind:
  //   cash paid RM 8.00 · cash unpaid RM 7.00 · online simulated · cancel A012 (TNG)
  await page.getByTestId('new-cash-order').click();
  await page.getByTestId('cash-sheet').locator('[data-item-id="croissant"]').click();
  await page.getByTestId('cash-create').click();
  await expect(page.getByTestId('toast')).toContainText('#A013 created · RM 8.00');
  await page.getByTestId('new-cash-order').click();
  await page.getByTestId('cash-sheet').locator('[data-item-id="banana"]').click();
  await page.getByTestId('cash-received').uncheck();
  await page.getByTestId('cash-create').click();
  await expect(page.getByTestId('toast')).toContainText('#A014 created · RM 7.00 · Not paid');
  await page.getByRole('button', { name: 'Simulate online order' }).click();
  await expect(card(page, 'A015')).toBeVisible();
  await card(page, 'A012').getByTestId('card-more').click(); // Cancel lives in More (Q14)
  await card(page, 'A012').getByRole('button', { name: 'Cancel order' }).click();
  await page
    .getByRole('dialog', { name: 'Cancel A012?' })
    .getByRole('button', { name: 'Cancel order' })
    .click();
  await expect(page.getByTestId('toast')).toContainText('#A012 cancelled');

  // An order on yesterday's business day (models a previous trading day).
  const db0 = await readDb(page);
  const today = db0.seedDate;
  const y = new Date(`${today}T00:00:00Z`);
  y.setUTCDate(y.getUTCDate() - 1);
  const yesterday = y.toISOString().slice(0, 10);
  await editDbSilently(
    page,
    `const src = db.orders.find((o) => o.order_no === 'A001');
     db.orders.push({ ...structuredClone(src), id: 'yday-1', order_no: 'A001',
       business_date: '${yesterday}', paid_at: '${yesterday}T03:00:00.000Z',
       public_token: 'f'.repeat(48), status: 'collected' });`
  );

  const db = await readDb(page);
  const mine = db.orders.filter((o) => ['A013', 'A014', 'A015'].includes(o.order_no ?? ''));
  expect(mine.map((o) => o.total_sen).slice(0, 2)).toEqual([800, 700]);

  await page.getByRole('link', { name: 'Sales' }).click();
  const k = await readKpis(page);
  const exp = expectedFor(db, today);
  expect(k).toEqual(exp);
  // and the deltas are exactly this test's orders
  const seed = expectedFor({ ...db, orders: db.orders.filter((o) => !mine.includes(o)) }, today);
  const a015 = mine.find((o) => o.order_no === 'A015')!;
  const a012 = db.orders.find((o) => o.order_no === 'A012')!;
  expect(k.gross - seed.gross).toBe(800 + 700 + a015.total_sen);
  expect(k.cash - seed.cash).toBe(1500);
  expect(k.outstanding - seed.outstanding).toBe(700);
  expect(k.orders - seed.orders).toBe(3);
  expect(k.cancelledN).toBe(2); // seed's Wei Jie + A012
  expect(k.cancelled).toBeGreaterThanOrEqual(a012.total_sen);
  expect(k.online).toBe(k.tng + k.duitnow);
  expect(k.online + k.cash).toBe(k.gross);

  // CSV for today: sums per order and overall
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-csv').click()
  ]);
  expect(download.suggestedFilename()).toBe(`orders-${today}.csv`);
  const raw = readFileSync((await download.path())!, 'utf8');
  expect(raw.charCodeAt(0), 'UTF-8 BOM for Excel').toBe(0xfeff);
  const [header, ...rows] = parseCsv(raw.slice(1)).filter((r) => r.length > 1);
  const col = (name: string) => {
    const i = header!.indexOf(name);
    expect(i, `CSV column "${name}"`).toBeGreaterThanOrEqual(0);
    return i;
  };
  const [cNo, cStatus, cQty, cUnit, cLine, cTotal] = [
    col('Order no'),
    col('Status'),
    col('Qty'),
    col('Unit price (RM)'),
    col('Line total (RM)'),
    col('Order total (RM)')
  ];
  const byOrder = new Map<string, { lines: number; total: number; status: string }>();
  for (const r of rows) {
    expect(csvSen(r[cUnit]!) * Number(r[cQty]), 'qty × unit = line').toBe(csvSen(r[cLine]!));
    const o = byOrder.get(r[cNo]!) ?? { lines: 0, total: csvSen(r[cTotal]!), status: r[cStatus]! };
    o.lines += csvSen(r[cLine]!);
    byOrder.set(r[cNo]!, o);
  }
  for (const [no, o] of byOrder) expect(o.lines, `${no}: lines sum to order total`).toBe(o.total);
  const paidToday = db.orders.filter((o) => o.paid_at && o.business_date === today);
  expect([...byOrder.keys()].sort()).toEqual(paidToday.map((o) => o.order_no!).sort());
  const csvGross = [...byOrder.values()]
    .filter((o) => o.status !== 'Cancelled')
    .reduce((n, o) => n + o.total, 0);
  expect(csvGross, 'CSV sales = Sales page').toBe(k.gross);
  await expect(page.getByTestId('toast')).toContainText(`Exported ${byOrder.size} orders`);

  // Another date: yesterday shows only yesterday's order
  await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(page.getByTestId('stats-date')).toHaveValue(yesterday);
  await expect(page.getByTestId('kpi-orders')).toHaveText('1');
  const yk = await readKpis(page);
  expect(yk).toEqual(expectedFor(await readDb(page), yesterday));
  const [ydl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('export-csv').click()
  ]);
  expect(ydl.suggestedFilename()).toBe(`orders-${yesterday}.csv`);
  const yrows = parseCsv(readFileSync((await ydl.path())!, 'utf8').slice(1)).filter(
    (r) => r.length > 1
  );
  expect(yrows.length - 1).toBe(db.orders.find((o) => o.id === 'yday-1')!.items.length);
});

test('S11 rush: 20 orders on the board, scrolling and tapping stay smooth', async ({
  page,
  browserName
}) => {
  await signIn(page);
  for (let i = 0; i < 20; i++) {
    await page.getByRole('button', { name: 'Simulate online order' }).click();
  }
  await expect(page.getByTestId('count-new')).toHaveText('23');
  await expect(page.getByTestId('order-card')).toHaveCount(23);

  // long tasks while scrolling to the bottom and back
  await page.evaluate(() => {
    const w = window as unknown as { __lt: number[] };
    w.__lt = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__lt.push(e.duration))).observe({
      type: 'longtask'
    });
  });
  // mobile WebKit has neither a mouse wheel nor long-task timing: only the tap is timed there
  if (browserName === 'chromium') {
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, 400);
    for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -400);
  }
  await page.waitForTimeout(300);
  const longTasks = await page.evaluate(() => (window as unknown as { __lt: number[] }).__lt);
  expect(Math.max(0, ...longTasks), 'longest main-thread task while scrolling (ms)').toBeLessThan(
    100
  );

  // a tap on the last card: visible change within 100 ms, only that card moves
  const last = page.getByTestId('order-card').last();
  const no = await last.getAttribute('data-order-no');
  await last.scrollIntoViewIfNeeded();
  const ms = await last.getByTestId('advance').evaluate(
    (btn) =>
      new Promise<number>((resolve) => {
        const cardEl = btn.closest('[data-testid="order-card"]')!;
        const t0 = performance.now();
        const mo = new MutationObserver(() => {
          // gone, disabled, or already sliding out (Svelte makes a leaving card inert)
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
  // WebKit only runs on GitHub's shared machines, where the time says little about an iPad:
  // a loose limit there still catches a board that freezes
  expect(ms, 'tap → visible change (ms)').toBeLessThan(browserName === 'chromium' ? 100 : 400);
  await expect(page.getByTestId('count-new')).toHaveText('22');
  await expect(card(page, no!)).toHaveCount(0);
});
