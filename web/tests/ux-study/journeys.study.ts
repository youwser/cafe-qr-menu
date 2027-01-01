/**
 * Persona journeys for the UX study (see playwright.study.config.ts). Each persona is
 * defined by its goal, not by the UI: it takes the most direct path the screen offers
 * (a one-tap "Add" in the Popular row when there is one and the defaults fit, the
 * item's own row otherwise), so the same script measures the menu before and after a
 * redesign.
 */
import { test } from '@playwright/test';
import { contextFor, DEVICES, Subject, type DeviceName } from './study.ts';

type Wish = { id: string; iced?: boolean; lessSugar?: boolean };

const only = process.env.STUDY_ONLY ? new RegExp(process.env.STUDY_ONLY) : null;
const shotDevices: DeviceName[] = ['iphone-se', 'iphone-13'];

// ---- steps -----------------------------------------------------------------------------
const row = (s: Subject, id: string) => s.page.locator(`li[data-item-id="${id}"]`);
const popularRow = (s: Subject, id: string) =>
  s.page.locator(`[data-testid="popular"] [data-popular-id="${id}"]`);

async function menuReady(s: Subject) {
  await s.until(row(s, 'latte'));
}

/** Add one item the way the screen makes easiest. */
async function add(s: Subject, w: Wish) {
  const custom = !!(w.iced || w.lessSugar);
  const pop = popularRow(s, w.id);
  if (await pop.count()) {
    if (!custom) return s.tap(pop.getByTestId('popular-add'), `popular add ${w.id}`);
    await s.tap(pop.getByTestId('popular-customise'), `popular customise ${w.id}`);
  } else {
    const r = row(s, w.id);
    const plus = r.getByTestId('quick-add');
    // no options: the row's "+" adds it; with options, a person taps the drink itself
    const direct = (await plus.getAttribute('aria-label'))?.startsWith('Add ') ?? false;
    if (direct && !custom) return s.tap(plus, `+ ${w.id}`);
    await s.tap(r.locator('.item__main'), `row ${w.id}`);
  }
  const sheet = s.page.getByTestId('item-sheet');
  await s.until(sheet);
  if (w.iced) await s.tap(sheet.locator('label:has(input[value=iced])'), 'Iced');
  if (w.lessSugar) await s.tap(sheet.locator('label:has(input[value="50"])'), 'Less sugar');
  const addBtn = sheet.getByTestId('item-add');
  const cue = sheet.getByTestId('item-choose-cue');
  if (await cue.isVisible()) await s.tap(cue, 'Choose options');
  const slim = sheet.getByTestId('item-add-slim');
  await s.tap((await addBtn.isVisible()) ? addBtn : slim, `sheet add ${w.id}`);
  await sheet.waitFor({ state: 'hidden' });
}

/** Cart → name → Pay → (mock TNG) Pay → status page with an order number. */
async function checkout(s: Subject, name: string) {
  await s.tap(s.page.getByTestId('cart-bar'), 'cart bar');
  const field = s.page.getByTestId('pickup-name');
  await s.tap(field, 'name field');
  await s.type(field, name);
  const pay = s.page.getByTestId('pay');
  await s.tap((await pay.isVisible()) ? pay : s.page.getByTestId('pay-slim-go'), 'Pay');
  await s.tap(s.page.getByTestId('mock-pay'), 'gateway Pay');
  await s.until(s.page.getByTestId('order-no'));
}

// ---- personas --------------------------------------------------------------------------
const PERSONAS: Record<string, (s: Subject) => Promise<void>> = {
  /** First time here, wants "an iced latte, less sugar". */
  'first-timer': async (s) => {
    await s.open('/');
    s.start();
    await menuReady(s);
    await add(s, { id: 'latte', iced: true, lessSugar: true });
    await checkout(s, 'Aisyah');
  },

  /**
   * A regular who ordered yesterday morning ("Aisyah", draft 13 h old) and wants the same
   * iced latte. A name the phone still knows should not be typed again.
   */
  regular: async (s) => {
    await s.seedStorage('kopi-cart-v1', {
      v: 1,
      savedAt: Date.now() - 13 * 3_600_000,
      lines: [],
      pickupName: 'Aisyah',
      note: '',
      method: 'tng'
    });
    await s.open('/');
    s.start();
    await menuReady(s);
    await add(s, { id: 'latte', iced: true });
    await s.tap(s.page.getByTestId('cart-bar'), 'cart bar');
    const field = s.page.getByTestId('pickup-name');
    if (!(await field.inputValue())) {
      await s.tap(field, 'name field');
      await s.type(field, 'Aisyah');
    }
    const pay = s.page.getByTestId('pay');
    await s.tap((await pay.isVisible()) ? pay : s.page.getByTestId('pay-slim-go'), 'Pay');
    await s.tap(s.page.getByTestId('mock-pay'), 'gateway Pay');
    await s.until(s.page.getByTestId('order-no'));
  },

  /** In a hurry: "any coffee, fast". Takes the first coffee offered, as it comes. */
  hurry: async (s) => {
    await s.open('/');
    s.start();
    await menuReady(s);
    const pop = s.page.getByTestId('popular-item');
    let id: string | null = null;
    for (let i = 0; i < (await pop.count()); i++) {
      const p = pop.nth(i);
      if ((await p.getAttribute('data-category')) === 'coffee') {
        id = await p.getAttribute('data-popular-id');
        break;
      }
    }
    id ??= await s.page
      .locator('#sec-coffee li[data-item-id]')
      .first()
      .getAttribute('data-item-id');
    await add(s, { id: id! });
    await checkout(s, 'Ravi');
  },

  /** A group order: three drinks and one food, all as they come. */
  group: async (s) => {
    await s.open('/');
    s.start();
    await menuReady(s);
    for (const id of ['latte', 'americano', 'tehtarik', 'croissant']) await add(s, { id });
    await checkout(s, 'Mei Ling');
  },

  /**
   * Makes a mistake and fixes it in the cart: adds a Latte without choosing iced and an
   * Americano by mistake, then in the cart changes the Latte to iced and removes the
   * Americano.
   */
  mistake: async (s) => {
    await s.open('/');
    s.start();
    await menuReady(s);
    await add(s, { id: 'latte' });
    await add(s, { id: 'americano' });
    await s.tap(s.page.getByTestId('cart-bar'), 'cart bar');
    const latte = s.page.getByTestId('cart-line').filter({ hasText: 'Latte' });
    await s.tap(latte.getByTestId('line-edit'), 'edit latte');
    const sheet = s.page.getByTestId('item-sheet');
    await s.until(sheet);
    await s.tap(sheet.locator('label:has(input[value=iced])'), 'Iced');
    await s.tap(sheet.getByTestId('item-add'), 'save edit');
    await sheet.waitFor({ state: 'hidden' });
    const amer = s.page.getByTestId('cart-line').filter({ hasText: 'Americano' });
    // a line with a problem has its own Remove; otherwise "−" at 1 removes the line
    const rm = amer.getByTestId('line-remove');
    await s.tap((await rm.count()) ? rm : amer.getByTestId('line-qty-less'), 'remove americano');
    await amer.waitFor({ state: 'detached' });
    const field = s.page.getByTestId('pickup-name');
    await s.tap(field, 'name field');
    await s.type(field, 'Daniel');
    const pay = s.page.getByTestId('pay');
    await s.tap((await pay.isVisible()) ? pay : s.page.getByTestId('pay-slim-go'), 'Pay');
    await s.tap(s.page.getByTestId('mock-pay'), 'gateway Pay');
    await s.until(s.page.getByTestId('order-no'));
  },

  /** Ordered earlier (unmeasured), comes back later from the QR / bookmark to check. */
  returning: async (s) => {
    await s.open('/');
    await menuReady(s);
    // setup, not measured: one croissant, paid
    await row(s, 'croissant').getByTestId('quick-add').click();
    await s.page.getByTestId('cart-bar').click();
    await s.page.getByTestId('pickup-name').fill('Farah');
    await s.page.getByTestId('pay').click();
    await s.page.getByTestId('mock-pay').click();
    await s.page.getByTestId('order-no').waitFor();
    await s.page.getByTestId('demo-advance').click(); // the barista starts making it
    await s.page.goto('about:blank');
    // later: scans the QR code again
    await s.open('/');
    s.start();
    await menuReady(s);
    await s.tap(s.page.getByTestId('order-pill'), 'your order pill');
    await s.until(s.page.getByTestId('order-no'));
  }
};

// ---- matrix ----------------------------------------------------------------------------
for (const device of Object.keys(DEVICES) as DeviceName[]) {
  for (const text of [1, 2] as const) {
    for (const [persona, run] of Object.entries(PERSONAS)) {
      const id = `${device}-${text * 100}-${persona}`;
      if (only && !only.test(id)) continue;
      test(id, async ({ browser }) => {
        const ctx = await browser.newContext(contextFor(device, text));
        const s = new Subject(ctx, id, shotDevices.includes(device));
        let error: string | null = null;
        try {
          await run(s);
        } catch (e) {
          error = (e as Error).message.split('\n')[0] ?? 'error';
        }
        const r = await s.result({ device, text, persona }, error);
        console.log(
          `${id}: ${r.ok ? 'ok' : `FAILED ${r.error}`} taps=${r.taps} time=${r.time_ms}ms scroll=${r.scroll_px}px dead=${r.dead_taps}`
        );
        await ctx.close();
      });
    }
  }
}
