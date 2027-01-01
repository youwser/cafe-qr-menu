import { describe, expect, it } from 'vitest';
import { hmacSha256Hex } from '../crypto.ts';
import {
  HITPAY_API_BASE,
  HITPAY_MAX_WEBHOOK_BYTES,
  HitPayProvider,
  type HitPayConfig
} from './hitpay.ts';
import {
  FIXTURE_PAYMENT_ID,
  FIXTURE_PR_ID,
  TEST_HITPAY_API_KEY,
  TEST_HITPAY_SALT,
  createPaymentResponse,
  paymentRequestEvent,
  signedHitPayHeaders
} from './hitpay.fixtures.ts';
import type { CreatePaymentInput } from './types.ts';

const NOW = Date.parse('2026-12-24T03:00:00Z');

interface Call {
  url: string;
  init: RequestInit;
}
function fakeFetch(respond: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetch = async (url: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(url), init };
    calls.push(call);
    return respond(call);
  };
  return { fetch, calls };
}
const jsonRes = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function provider(over: Partial<HitPayConfig> = {}) {
  const f = fakeFetch(() => jsonRes(createPaymentResponse()));
  const p = new HitPayProvider({
    apiKey: TEST_HITPAY_API_KEY,
    webhookSalt: TEST_HITPAY_SALT,
    env: 'sandbox',
    fetch: f.fetch,
    now: () => NOW,
    ...over
  });
  return { p, calls: f.calls };
}

const input: CreatePaymentInput = {
  orderId: '11111111-2222-4333-8444-555555555555',
  amountSen: 1250,
  currency: 'MYR',
  method: 'tng',
  description: 'Takeaway order',
  returnUrl: 'https://order.example.test/order/tok123',
  webhookUrl: 'https://db.example.test/functions/v1/payment-webhook',
  expiresAt: new Date(NOW + 15 * 60_000)
};

async function signed(body: unknown, opts: Parameters<typeof signedHitPayHeaders>[1] = {}) {
  const raw = JSON.stringify(body);
  return { raw, headers: await signedHitPayHeaders(raw, opts) };
}

describe('HitPayProvider config', () => {
  it('refuses to start without an API key or webhook salt, or with an unknown env', () => {
    expect(() => provider({ apiKey: '' })).toThrow(/HITPAY_API_KEY/);
    expect(() => provider({ webhookSalt: '' })).toThrow(/HITPAY_WEBHOOK_SALT/);
    expect(() => provider({ env: 'prod' as never })).toThrow(/HITPAY_ENV/);
  });

  it('refuses sandbox when APP_ENV=production unless explicitly allowed', () => {
    expect(() => provider({ appEnv: 'production' })).toThrow(/sandbox/);
    expect(provider({ appEnv: 'production', allowSandboxInProduction: true }).p.name).toBe(
      'hitpay'
    );
    expect(provider({ appEnv: 'production', env: 'live' }).p.name).toBe('hitpay');
  });

  it('documented API bases (docs.hitpayapp.com/apis/guide/online-payments)', () => {
    expect(HITPAY_API_BASE).toEqual({
      sandbox: 'https://api.sandbox.hit-pay.com',
      live: 'https://api.hit-pay.com'
    });
  });
});

describe('HitPayProvider.createPayment', () => {
  it('builds the exact Create Payment Request call', async () => {
    const { p, calls } = provider();
    const out = await p.createPayment(input);
    expect(out).toEqual({
      gatewayRef: FIXTURE_PR_ID,
      redirectUrl: createPaymentResponse().url
    });
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe('https://api.sandbox.hit-pay.com/v1/payment-requests');
    expect(init.method).toBe('POST');
    const h = new Headers(init.headers);
    expect(h.get('x-business-api-key')).toBe(TEST_HITPAY_API_KEY);
    expect(h.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(h.get('x-requested-with')).toBe('XMLHttpRequest');
    expect(h.get('accept')).toBe('application/json');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    const body = new URLSearchParams(String(init.body));
    expect([...body.entries()]).toEqual([
      ['amount', '12.50'],
      ['currency', 'MYR'],
      ['payment_methods[]', 'touch_n_go'],
      ['reference_number', input.orderId],
      ['redirect_url', input.returnUrl],
      ['purpose', 'Takeaway order'],
      ['allow_repeated_payments', 'false'],
      ['expires_after', '15 mins']
    ]);
    // No customer data and no deprecated `webhook` parameter; the status token is not the reference.
    for (const k of ['email', 'name', 'phone', 'webhook']) expect(body.has(k)).toBe(false);
    expect(body.get('reference_number')).not.toContain('tok123');
  });

  it('maps DuitNow and uses the live base URL in live mode', async () => {
    const { p, calls } = provider({ env: 'live' });
    await p.createPayment({ ...input, method: 'duitnow' });
    expect(calls[0]!.url).toBe('https://api.hit-pay.com/v1/payment-requests');
    expect(new URLSearchParams(String(calls[0]!.init.body)).getAll('payment_methods[]')).toEqual([
      'duitnow'
    ]);
  });

  it('sandbox may override the methods (sandbox cannot simulate TNG/DuitNow)', async () => {
    const { p, calls } = provider({ sandboxMethods: ['card'] });
    await p.createPayment(input);
    expect(new URLSearchParams(String(calls[0]!.init.body)).getAll('payment_methods[]')).toEqual([
      'card'
    ]);
    expect(() => provider({ env: 'live', sandboxMethods: ['card'] })).toThrow(/sandbox/);
  });

  it.each([
    [1, '0.01'],
    [10, '0.10'],
    [1250, '12.50'],
    [999999, '9999.99']
  ])('amount %i sen is sent as %s', async (sen, dec) => {
    const f = fakeFetch(() => jsonRes(createPaymentResponse({ amount: dec })));
    const { p } = provider({ fetch: f.fetch });
    await p.createPayment({ ...input, amountSen: sen });
    expect(new URLSearchParams(String(f.calls[0]!.init.body)).get('amount')).toBe(dec);
  });

  it('expires_after never drops below 1 minute', async () => {
    const { p, calls } = provider();
    await p.createPayment({ ...input, expiresAt: new Date(NOW + 20_000) });
    expect(new URLSearchParams(String(calls[0]!.init.body)).get('expires_after')).toBe('1 mins');
  });

  it('fails (without leaking the key or body) on HTTP errors and odd responses', async () => {
    const cases: Response[] = [
      jsonRes({ message: 'Invalid business api key' }, 401),
      jsonRes({ errors: {} }, 422),
      new Response('not json', { status: 200 }),
      jsonRes({ ...createPaymentResponse(), id: '' }),
      jsonRes({ ...createPaymentResponse(), id: '../../x' }),
      jsonRes({ ...createPaymentResponse(), url: 'http://securecheckout.hit-pay.com/x' }),
      jsonRes({ ...createPaymentResponse(), url: 'https://evil.example/hit-pay.com' }),
      jsonRes({ ...createPaymentResponse(), amount: '99.00' }),
      jsonRes({ ...createPaymentResponse(), currency: 'SGD' })
    ];
    for (const res of cases) {
      const { p } = provider({ fetch: fakeFetch(() => res).fetch });
      const err = await p.createPayment(input).then(
        () => null,
        (e: unknown) => e as Error
      );
      expect(err).toBeInstanceOf(Error);
      expect(err!.message).not.toContain(TEST_HITPAY_API_KEY);
      expect(err!.message).not.toContain('Invalid business api key');
    }
  });

  it('times out well inside the 30 s SR-01 claim window', async () => {
    const hanging = fakeFetch(
      ({ init }) =>
        new Promise<Response>((_, reject) => {
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        })
    );
    const { p } = provider({ fetch: hanging.fetch, timeoutMs: 20 });
    await expect(p.createPayment(input)).rejects.toThrow(/timed out|aborted/);
    expect(
      new HitPayProvider({
        apiKey: 'k',
        webhookSalt: 's',
        env: 'sandbox'
      }).timeoutMs
    ).toBeLessThan(30_000);
  });

  it('refuses non-MYR and non-integer amounts before calling HitPay', async () => {
    const { p, calls } = provider();
    await expect(p.createPayment({ ...input, amountSen: 12.5 })).rejects.toThrow();
    await expect(p.createPayment({ ...input, amountSen: 0 })).rejects.toThrow();
    await expect(p.createPayment({ ...input, currency: 'SGD' as 'MYR' })).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe('HitPayProvider.verifyWebhook (Hitpay-Signature = HMAC-SHA256(raw body, per-webhook salt))', () => {
  it('accepts a correctly signed body (upper-case hex too)', async () => {
    const { p } = provider();
    const { raw, headers } = await signed(paymentRequestEvent());
    expect(await p.verifyWebhook(raw, headers)).toBe(true);
    headers.set('hitpay-signature', headers.get('hitpay-signature')!.toUpperCase());
    expect(await p.verifyWebhook(raw, headers)).toBe(true);
  });

  it('rejects tampered body, wrong salt, missing or malformed header', async () => {
    const { p } = provider();
    const { raw, headers } = await signed(paymentRequestEvent());
    expect(await p.verifyWebhook(raw.replace('12.50', '0.01'), headers)).toBe(false);
    expect(await p.verifyWebhook(`${raw} `, headers)).toBe(false);

    const wrong = await signedHitPayHeaders(raw, { salt: 'another-salt-0123456789abcdef' });
    expect(await p.verifyWebhook(raw, wrong)).toBe(false);

    const missing = new Headers(headers);
    missing.delete('hitpay-signature');
    expect(await p.verifyWebhook(raw, missing)).toBe(false);

    for (const bad of ['', 'abc', 'g'.repeat(64), `${headers.get('hitpay-signature')}00`]) {
      const h = new Headers(headers);
      h.set('hitpay-signature', bad);
      expect(await p.verifyWebhook(raw, h)).toBe(false);
    }
  });

  it('the API-key salt (legacy `hmac` field) is not accepted for event webhooks', async () => {
    const { p } = provider();
    const raw = JSON.stringify(paymentRequestEvent());
    const h = await signedHitPayHeaders(raw, { salt: TEST_HITPAY_API_KEY });
    expect(await p.verifyWebhook(raw, h)).toBe(false);
    // legacy form-encoded callback with an hmac field: no header, refused
    const legacy = 'payment_id=x&payment_request_id=y&status=completed&hmac=' + 'a'.repeat(64);
    expect(
      await p.verifyWebhook(
        legacy,
        new Headers({ 'content-type': 'application/x-www-form-urlencoded' })
      )
    ).toBe(false);
  });

  it('rejects oversized bodies before computing the HMAC', async () => {
    const { p } = provider();
    const raw = JSON.stringify({
      ...paymentRequestEvent(),
      pad: 'x'.repeat(HITPAY_MAX_WEBHOOK_BYTES)
    });
    const h = new Headers({ 'hitpay-signature': await hmacSha256Hex(TEST_HITPAY_SALT, raw) });
    expect(await p.verifyWebhook(raw, h)).toBe(false);
  });
});

describe('HitPayProvider.parseEvent', () => {
  it('maps a completed payment request to payment.paid with exact sen', async () => {
    const { p } = provider();
    const { raw, headers } = await signed(paymentRequestEvent());
    const e = p.parseEvent(raw, headers);
    expect(e).toMatchObject({
      eventId: `payment_request.completed:${FIXTURE_PAYMENT_ID}`,
      type: 'payment.paid',
      gatewayRef: FIXTURE_PR_ID,
      amountSen: 1250,
      currency: 'MYR',
      status: 'completed'
    });
  });

  it('keeps only allowlisted, non-personal fields in raw', async () => {
    const { p } = provider();
    const { raw, headers } = await signed(paymentRequestEvent());
    const e = p.parseEvent(raw, headers);
    const text = JSON.stringify(e.raw);
    for (const pii of ['Test Payer', 'payer@example.test', '+60120000000']) {
      expect(text).not.toContain(pii);
    }
    expect(e.raw).toMatchObject({
      id: FIXTURE_PR_ID,
      status: 'completed',
      amount: '12.50',
      currency: 'MYR',
      event: 'payment_request.completed',
      payment_id: FIXTURE_PAYMENT_ID
    });
  });

  it('a failed payment request is payment.failed (never paid)', async () => {
    const { p } = provider();
    const { raw, headers } = await signed(paymentRequestEvent({ status: 'failed' }), {
      type: 'failed'
    });
    expect(p.parseEvent(raw, headers)).toMatchObject({
      type: 'payment.failed',
      status: 'failed',
      eventId: `payment_request.failed:${FIXTURE_PAYMENT_ID}`
    });
  });

  it('headers can only downgrade: a non-completed body is never paid, and vice versa', async () => {
    const { p } = provider();
    let s = await signed(paymentRequestEvent({ status: 'failed' }), { type: 'completed' });
    expect(p.parseEvent(s.raw, s.headers).type).not.toBe('payment.paid');
    s = await signed(paymentRequestEvent(), { type: 'failed' });
    expect(p.parseEvent(s.raw, s.headers).type).not.toBe('payment.paid');
    s = await signed(paymentRequestEvent(), { object: 'charge', type: 'created' });
    expect(p.parseEvent(s.raw, s.headers).type).toBe('payment.other');
    const noObj = new Headers(s.headers);
    noObj.delete('hitpay-event-object');
    expect(p.parseEvent(s.raw, noObj).type).toBe('payment.other');
  });

  it('other event objects (e.g. charge.created) are recorded as payment.other', async () => {
    const { p } = provider();
    const charge = {
      id: '9e9a3451-a3e5-4fc5-9dfc-bc75e67c8808',
      status: 'succeeded',
      currency: 'myr',
      amount: 12.5,
      payment_request_id: FIXTURE_PR_ID,
      customer: { name: 'Test Payer', email: 'payer@example.test' }
    };
    const { raw, headers } = await signed(charge, { object: 'charge', type: 'created' });
    const e = p.parseEvent(raw, headers);
    expect(e).toMatchObject({
      type: 'payment.other',
      eventId: 'charge.created:9e9a3451-a3e5-4fc5-9dfc-bc75e67c8808',
      gatewayRef: FIXTURE_PR_ID,
      amountSen: 1250,
      currency: 'MYR'
    });
    expect(JSON.stringify(e.raw)).not.toContain('payer@example.test');
  });

  it('without a payments entry the payment request id is the idempotency key', async () => {
    const { p } = provider();
    const { raw, headers } = await signed(paymentRequestEvent({ paymentId: null }));
    expect(p.parseEvent(raw, headers)).toMatchObject({
      type: 'payment.paid',
      eventId: `payment_request.completed:${FIXTURE_PR_ID}`,
      amountSen: 1250
    });
  });

  it('a retried delivery yields the same event id (idempotent)', async () => {
    const { p } = provider();
    const a = await signed(paymentRequestEvent());
    const b = await signed(paymentRequestEvent());
    expect(p.parseEvent(a.raw, a.headers).eventId).toBe(p.parseEvent(b.raw, b.headers).eventId);
  });

  it('passes the currency through upper-cased (the RPC rejects non-MYR)', async () => {
    const { p } = provider();
    const { raw, headers } = await signed(paymentRequestEvent({ currency: 'SGD' }));
    expect(p.parseEvent(raw, headers)).toMatchObject({ type: 'payment.paid', currency: 'SGD' });
  });

  it('rejects malformed or imprecise paid events', async () => {
    const { p } = provider();
    const bad: unknown[] = [
      paymentRequestEvent({ amount: '12.505' }),
      paymentRequestEvent({ amount: '1e3' }),
      paymentRequestEvent({ amount: '-12.50' }),
      paymentRequestEvent({ amount: 12.505 }),
      { ...paymentRequestEvent(), id: '' },
      { ...paymentRequestEvent(), id: 42 },
      { ...paymentRequestEvent({ paymentId: null }), currency: undefined },
      { ...paymentRequestEvent({ paymentId: '' }) },
      []
    ];
    for (const body of bad) {
      const { raw, headers } = await signed(body);
      expect(() => p.parseEvent(raw, headers)).toThrow();
    }
    const h = await signedHitPayHeaders('not json');
    expect(() => p.parseEvent('not json', h)).toThrow();
  });
});

describe('HitPayProvider.parseEvent: money that needs a person', () => {
  it('payment and request amounts or currencies differ: a paid event with `conflict`', async () => {
    const { p } = provider();
    const amount = paymentRequestEvent();
    amount.payments[0]!.amount = '5.00';
    const a = await signed(amount);
    expect(p.parseEvent(a.raw, a.headers)).toMatchObject({
      type: 'payment.paid',
      amountSen: 500,
      conflict: 'amount'
    });
    const c = await signed({ ...paymentRequestEvent(), currency: 'ringgit' });
    expect(p.parseEvent(c.raw, c.headers)).toMatchObject({ conflict: 'currency' });
  });

  it('claimedGatewayRef reads only a well-formed id and never throws', () => {
    const { p } = provider();
    expect(p.claimedGatewayRef(JSON.stringify({ id: FIXTURE_PR_ID }))).toBe(FIXTURE_PR_ID);
    expect(
      p.claimedGatewayRef(JSON.stringify({ id: 'charge', payment_request_id: FIXTURE_PR_ID }))
    ).toBe(FIXTURE_PR_ID);
    for (const junk of ['', 'x', '[]', 'null', '{}', '{"id":5}', '{"id":"a b"}', '{"id":""}']) {
      expect(p.claimedGatewayRef(junk), junk).toBeNull();
    }
  });
});

// ---- webhook-miss fallback: Get Payment Request Status ---------------------------------
// GET /v1/payment-requests/{request_id}, header X-BUSINESS-API-KEY
// (docs.hitpayapp.com/apis/payment-request/get-payment-status).
describe('HitPayProvider.getPaymentStatus', () => {
  function statusProvider(respond: (call: Call) => Response | Promise<Response>) {
    const f = fakeFetch(respond);
    const p = new HitPayProvider({
      apiKey: TEST_HITPAY_API_KEY,
      webhookSalt: TEST_HITPAY_SALT,
      env: 'sandbox',
      fetch: f.fetch,
      now: () => NOW
    });
    return { p, calls: f.calls };
  }

  it('builds the documented GET call (no body, API key header)', async () => {
    const { p, calls } = statusProvider(() => jsonRes(paymentRequestEvent()));
    await p.getPaymentStatus(FIXTURE_PR_ID);
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe(`https://api.sandbox.hit-pay.com/v1/payment-requests/${FIXTURE_PR_ID}`);
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
    const h = new Headers(init.headers);
    expect(h.get('x-business-api-key')).toBe(TEST_HITPAY_API_KEY);
    expect(h.get('x-requested-with')).toBe('XMLHttpRequest');
    expect(h.get('accept')).toBe('application/json');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('completed: a paid event keyed status-check:<payment request id>, amount in sen, no payer data', async () => {
    const { p } = statusProvider(() => jsonRes(paymentRequestEvent({ amount: '12.50' })));
    const ev = await p.getPaymentStatus(FIXTURE_PR_ID);
    expect(ev).toMatchObject({
      eventId: `status-check:${FIXTURE_PR_ID}`,
      type: 'payment.paid',
      gatewayRef: FIXTURE_PR_ID,
      amountSen: 1250,
      currency: 'MYR',
      status: 'completed'
    });
    const raw = JSON.stringify(ev!.raw);
    for (const s of ['Test Payer', 'payer@example.test', '+60120000000']) {
      expect(raw).not.toContain(s);
    }
    expect(ev!.raw).toMatchObject({ id: FIXTURE_PR_ID, status: 'completed' });
  });

  it('lower-case currency from the API is normalised; other currencies pass through for the RPC to reject', async () => {
    const lower = statusProvider(() => jsonRes(paymentRequestEvent({ currency: 'myr' })));
    expect(await lower.p.getPaymentStatus(FIXTURE_PR_ID)).toMatchObject({ currency: 'MYR' });
    const sgd = statusProvider(() => jsonRes(paymentRequestEvent({ currency: 'SGD' })));
    expect(await sgd.p.getPaymentStatus(FIXTURE_PR_ID)).toMatchObject({
      type: 'payment.paid',
      currency: 'SGD'
    });
  });

  it('pending / failed / expired / canceled are never paid', async () => {
    for (const [status, type] of [
      ['pending', 'payment.other'],
      ['failed', 'payment.failed'],
      ['expired', 'payment.other'],
      ['canceled', 'payment.other'],
      ['inactive', 'payment.other']
    ] as const) {
      const { p } = statusProvider(() =>
        jsonRes(paymentRequestEvent({ status, paymentId: status === 'pending' ? null : undefined }))
      );
      expect(await p.getPaymentStatus(FIXTURE_PR_ID)).toMatchObject({ type, status });
    }
  });

  it('completed but no succeeded payment: refused', async () => {
    const noSucceeded = statusProvider(() =>
      jsonRes(paymentRequestEvent({ paymentStatus: 'pending' }))
    );
    await expect(noSucceeded.p.getPaymentStatus(FIXTURE_PR_ID)).rejects.toThrow();
  });

  it('payment and request disagree: reported with `conflict`, not thrown away', async () => {
    const amount = paymentRequestEvent();
    amount.payments[0]!.amount = '1.00';
    expect(
      await statusProvider(() => jsonRes(amount)).p.getPaymentStatus(FIXTURE_PR_ID)
    ).toMatchObject({ type: 'payment.paid', amountSen: 100, conflict: 'amount' });
    const currency = { ...paymentRequestEvent(), currency: 'SGD' };
    expect(
      await statusProvider(() => jsonRes(currency)).p.getPaymentStatus(FIXTURE_PR_ID)
    ).toMatchObject({ type: 'payment.paid', currency: 'MYR', conflict: 'currency' });
  });

  it('two kept payments on one request: the second comes along with its own id', async () => {
    const body = paymentRequestEvent();
    const p = body.payments[0]!;
    body.payments = [
      { ...p, id: 'refunded', refunded_amount: p.amount as string },
      p,
      { ...p, id: 'second' },
      { ...p, id: 'failed-one', status: 'failed' }
    ];
    const e = await statusProvider(() => jsonRes(body)).p.getPaymentStatus(FIXTURE_PR_ID);
    expect(e).toMatchObject({
      type: 'payment.paid',
      paymentId: p.id,
      eventId: `status-check:${FIXTURE_PR_ID}`
    });
    expect(e!.others).toHaveLength(1);
    expect(e!.others![0]).toMatchObject({
      type: 'payment.paid',
      paymentId: 'second',
      eventId: `status-check:${FIXTURE_PR_ID}:second`
    });
  });

  it('404 = unknown payment request (null); other HTTP errors, bad JSON, another id or timeout throw', async () => {
    const nf = statusProvider(() => jsonRes({ message: 'No query results' }, 404));
    expect(await nf.p.getPaymentStatus(FIXTURE_PR_ID)).toBeNull();
    const err = statusProvider(() => jsonRes({}, 500));
    await expect(err.p.getPaymentStatus(FIXTURE_PR_ID)).rejects.toThrow(/HTTP 500/);
    const bad = statusProvider(() => new Response('nope', { status: 200 }));
    await expect(bad.p.getPaymentStatus(FIXTURE_PR_ID)).rejects.toThrow();
    const other = statusProvider(() =>
      jsonRes(paymentRequestEvent({ id: 'b03e3915-5ec0-44de-a02b-0af213b62b35' }))
    );
    await expect(other.p.getPaymentStatus(FIXTURE_PR_ID)).rejects.toThrow(/id/);
    const slow = new HitPayProvider({
      apiKey: TEST_HITPAY_API_KEY,
      webhookSalt: TEST_HITPAY_SALT,
      env: 'sandbox',
      timeoutMs: 20,
      fetch: (_url, init) =>
        new Promise((_r, reject) =>
          init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
        )
    });
    await expect(slow.getPaymentStatus(FIXTURE_PR_ID)).rejects.toThrow(/timed out/);
  });

  it('refuses a malformed gateway ref without calling HitPay', async () => {
    const { p, calls } = statusProvider(() => jsonRes(paymentRequestEvent()));
    for (const ref of ['', '../x', 'a/b', 'a?b=1', 'x'.repeat(200)]) {
      await expect(p.getPaymentStatus(ref)).rejects.toThrow();
    }
    expect(calls).toHaveLength(0);
  });
});

describe('S3-07 the time budget covers the response body, not only the headers', () => {
  it('a HitPay answer that stalls mid-body times out (createPayment and getPaymentStatus)', async () => {
    const p = new HitPayProvider({
      apiKey: TEST_HITPAY_API_KEY,
      webhookSalt: TEST_HITPAY_SALT,
      env: 'sandbox',
      timeoutMs: 30,
      fetch: (_url, init) => {
        const body = new ReadableStream({
          start: (c) => init.signal!.addEventListener('abort', () => c.error(new Error('aborted')))
        });
        return Promise.resolve(new Response(body));
      }
    });
    await expect(p.getPaymentStatus(FIXTURE_PR_ID)).rejects.toThrow(/timed out/);
    await expect(
      p.createPayment({
        orderId: '00000000-0000-4000-8000-000000000001',
        amountSen: 1250,
        currency: 'MYR',
        method: 'tng',
        description: 'Takeaway order',
        returnUrl: 'https://order.example.test/r/x',
        webhookUrl: 'https://db.example.test/w',
        expiresAt: new Date(Date.now() + 600_000)
      })
    ).rejects.toThrow(/timed out/);
  }, 2_000);
});
