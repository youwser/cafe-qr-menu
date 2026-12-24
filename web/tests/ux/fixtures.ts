/**
 * Route mocks for the customer UX tests. The customer build (tests/ux/serve.mjs) points at
 * a fake Supabase host; every call is answered here, so the tests need no backend.
 * Shapes follow web/src/lib/api/public.ts. Money is integer sen. No real keys anywhere.
 */
import type { Page, Route } from '@playwright/test';

export const API = 'https://ux-fixture.supabase.invalid';
export const TOKEN = 'a'.repeat(48);
export const MOCK_REF = `mock_${'b'.repeat(32)}`;
/** RT-04: the gateway return link carries this, never TOKEN. */
export const RETURN_REF = 'c'.repeat(32);

type Item = {
  id: string;
  category_id: string;
  name: string;
  price_sen: number;
  has_temp?: boolean;
  iced_only?: boolean;
  has_size?: boolean;
  has_sugar?: boolean;
  has_extras?: boolean;
  sold_out?: boolean;
};

const CATEGORIES = [
  ['coffee', 'Coffee'],
  ['noncoffee', 'Non-coffee'],
  ['tea', 'Tea'],
  ['pastry', 'Pastry & Snacks']
].map(([id, name], i) => ({ id, name, name_i18n: {}, sort: (i + 1) * 10, active: true }));

const drink = { has_temp: true, has_size: true, has_sugar: true, has_extras: true };
const ITEMS: Item[] = [
  { id: 'americano', category_id: 'coffee', name: 'Americano', price_sen: 900, ...drink },
  { id: 'latte', category_id: 'coffee', name: 'Latte', price_sen: 1200, ...drink },
  { id: 'cappuccino', category_id: 'coffee', name: 'Cappuccino', price_sen: 1100, ...drink },
  { id: 'mocha', category_id: 'coffee', name: 'Mocha', price_sen: 1300, ...drink },
  {
    id: 'kopio',
    category_id: 'coffee',
    name: 'Kopi-O',
    price_sen: 500,
    ...drink,
    has_extras: false
  },
  {
    id: 'kopipeng',
    category_id: 'coffee',
    name: 'Kopi Peng',
    price_sen: 650,
    iced_only: true,
    has_size: true,
    has_sugar: true
  },
  { id: 'matcha', category_id: 'noncoffee', name: 'Matcha Latte', price_sen: 1400, ...drink },
  {
    id: 'choc',
    category_id: 'noncoffee',
    name: 'Chocolate',
    price_sen: 1100,
    ...drink,
    has_extras: false
  },
  {
    id: 'tehtarik',
    category_id: 'tea',
    name: 'Teh Tarik',
    price_sen: 500,
    ...drink,
    has_extras: false
  },
  {
    id: 'earlgrey',
    category_id: 'tea',
    name: 'Earl Grey',
    price_sen: 800,
    has_temp: true,
    has_sugar: true
  },
  { id: 'croissant', category_id: 'pastry', name: 'Butter Croissant', price_sen: 800 },
  {
    id: 'almond',
    category_id: 'pastry',
    name: 'Almond Croissant',
    price_sen: 1100,
    sold_out: true
  },
  { id: 'banana', category_id: 'pastry', name: 'Banana Bread', price_sen: 700 },
  { id: 'cookie', category_id: 'pastry', name: 'Chocolate Chip Cookie', price_sen: 600 }
];

const OPTIONS = [
  { code: 'iced', kind: 'temp', price_sen: 100, sort: 10, active: true },
  { code: 'large', kind: 'size', price_sen: 200, sort: 20, active: true },
  { code: 'extra_shot', kind: 'extra', price_sen: 200, sort: 30, active: true },
  { code: 'oat_milk', kind: 'extra', price_sen: 200, sort: 40, active: true }
];

export interface Backend {
  /** status returned by get_order_status (mutable during a test) */
  status: string;
  orderNo: string | null;
  paused: boolean;
  menuFails: boolean;
  /** extra latency per API call (route-fulfilled responses bypass CDP throttling) */
  latencyMs: number;
  createOrderBodies: unknown[];
  statusCalls: number[];
  mockPayPosts: number;
  /** menu_items.image_url per item id (others stay null) */
  images: Record<string, string>;
  /** item ids currently sold out (mutable during a test) */
  soldOut: string[];
  /** item ids in the "Popular" row (default: the seed's five picks) */
  featured: string[];
  /** business info columns of public.settings (default: all NULL, like the seed) */
  info: Record<string, string | null>;
  /** request URLs (path + query) of every API call, in order */
  calls: string[];
  /** check-payment request bodies (webhook-miss fallback) */
  checkBodies: unknown[];
  /** what check-payment answers; 'paid' also flips status to received */
  checkState: string;
}

/** 1×1 PNG in a coffee colour. */
const PIXEL_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNY5JL6HwAE2QJWlwqBSQAAAABJRU5ErkJggg==',
  'base64'
);

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify(body)
  });

/** What the server would charge for this create-order body. */
function totalOf(body: unknown): number {
  const price = (id: string) =>
    (ITEMS as readonly { id: string; price_sen: number }[]).find((i) => i.id === id)!.price_sen;
  const extra = (code: string) => OPTIONS.find((o) => o.code === code)?.price_sen ?? 0;
  const { lines } = body as {
    lines: {
      item_id: string;
      qty: number;
      options: { temp?: string; size?: string; extras?: string[] };
    }[];
  };
  return lines.reduce(
    (sum, l) =>
      sum +
      l.qty *
        (price(l.item_id) +
          [l.options.temp, l.options.size, ...(l.options.extras ?? [])].reduce(
            (n, c) => n + (c ? extra(c) : 0),
            0
          )),
    0
  );
}

/** Install the fake backend on a page. Mutate the returned object to change server state. */
export async function fakeBackend(page: Page, init: Partial<Backend> = {}): Promise<Backend> {
  const b: Backend = {
    status: 'received',
    orderNo: 'A007',
    paused: false,
    menuFails: false,
    latencyMs: 0,
    createOrderBodies: [],
    statusCalls: [],
    mockPayPosts: 0,
    images: {},
    soldOut: [],
    featured: ['kopio', 'latte', 'americano', 'tehtarik', 'croissant'],
    info: {},
    checkBodies: [],
    checkState: 'pending',
    calls: [],
    ...init
  };
  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': 'GET, POST, OPTIONS'
        }
      });
    if (b.latencyMs) await new Promise((r) => setTimeout(r, b.latencyMs));
    const url = new URL(req.url());
    const p = url.pathname;
    b.calls.push(`${p}${url.search}`);
    // item pictures: "missing" in the file name answers 404, anything else a small PNG
    if (p.startsWith('/storage/v1/object/public/'))
      return p.includes('missing')
        ? route.fulfill({ status: 404, body: 'not found' })
        : route.fulfill({
            status: 200,
            contentType: 'image/png',
            headers: { 'access-control-allow-origin': '*' },
            body: PIXEL_PNG
          });
    if (p.startsWith('/rest/v1/') && b.menuFails && !p.includes('/rpc/'))
      return route.abort('internetdisconnected');
    if (p === '/rest/v1/categories') return json(route, CATEGORIES);
    if (p === '/rest/v1/menu_items')
      return json(
        route,
        ITEMS.map((i, n) => ({
          has_temp: false,
          iced_only: false,
          has_size: false,
          has_sugar: false,
          has_extras: false,
          sold_out: false,
          description: `${i.name} — fixture item.`,
          i18n: {},
          icon: 'cup',
          image_url: b.images[i.id] ?? null,
          sort: n * 10,
          active: true,
          featured: b.featured.includes(i.id),
          ...i,
          ...(b.soldOut.includes(i.id) ? { sold_out: true } : {})
        }))
      );
    if (p === '/rest/v1/option_prices') return json(route, OPTIONS);
    if (p === '/rest/v1/settings')
      return json(route, [
        {
          business_name: 'Kopi Kinari (fixture)',
          online_paused: b.paused,
          timezone: 'Asia/Kuala_Lumpur',
          halal_status: null,
          opening_hours: null,
          location: null,
          location_url: null,
          contact_phone: null,
          ...b.info
        }
      ]);
    if (p === '/rest/v1/rpc/get_order_status') {
      b.statusCalls.push(Date.now());
      return json(route, {
        order_no: b.status === 'awaiting_payment' || b.status === 'expired' ? null : b.orderNo,
        status: b.status,
        pickup_name: 'Aisyah',
        total_sen: 2100,
        method: 'tng',
        items: [
          {
            name: 'Latte',
            qty: 1,
            options: { temp: 'iced', size: 'regular', sugar: 50, extras: [] },
            note: null,
            unit_price_sen: 1300,
            line_total_sen: 1300
          },
          {
            name: 'Butter Croissant',
            qty: 1,
            options: {},
            note: null,
            unit_price_sen: 800,
            line_total_sen: 800
          }
        ]
      });
    }
    if (p === '/rest/v1/rpc/get_order_status_by_return_ref') {
      const { p_ref } = req.postDataJSON() as { p_ref: string };
      if (p_ref !== RETURN_REF) return json(route, null);
      const paid = !['awaiting_payment', 'expired'].includes(b.status);
      return json(route, {
        status: b.status,
        order_no: paid ? b.orderNo : null,
        total_sen: 2100
      });
    }
    if (p === '/functions/v1/check-payment') {
      b.checkBodies.push(req.postDataJSON());
      if (b.checkState === 'paid' && b.status === 'awaiting_payment') b.status = 'received';
      return json(route, { state: b.checkState });
    }
    if (p === '/functions/v1/create-order') {
      const body = req.postDataJSON() as unknown;
      b.createOrderBodies.push(body);
      if (b.paused) return json(route, { error: 'online_paused' }, 409);
      b.status = 'awaiting_payment';
      return json(route, {
        token: TOKEN,
        returnRef: RETURN_REF,
        redirectUrl: `${req.headers()['origin'] ?? ''}/pay/mock/${MOCK_REF}`,
        totalSen: totalOf(body),
        expiresAt: new Date(Date.now() + 15 * 60_000).toISOString()
      });
    }
    if (p === '/functions/v1/mock-gateway') {
      if (req.method() === 'GET')
        return json(route, {
          amountSen: 2100,
          status: b.status,
          businessName: 'Kopi Kinari (fixture)',
          returnPath: `/r/${RETURN_REF}`
        });
      b.mockPayPosts++;
      const { result } = req.postDataJSON() as { result: string };
      b.status = result === 'paid' ? 'received' : 'awaiting_payment';
      return json(route, { delivered: true, outcome: result, returnPath: `/r/${RETURN_REF}` });
    }
    return json(route, { error: 'not_found' }, 404);
  });
  return b;
}

/** Fields that must never be sent by the client (the server prices everything). */
export const PRICE_KEYS = /price|total|amount|_sen\b|subtotal/i;
export function priceKeysIn(v: unknown, path = ''): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => priceKeysIn(x, `${path}[${i}]`));
  if (v && typeof v === 'object')
    return Object.entries(v).flatMap(([k, x]) => [
      ...(PRICE_KEYS.test(k) ? [`${path}.${k}`] : []),
      ...priceKeysIn(x, `${path}.${k}`)
    ]);
  return [];
}
