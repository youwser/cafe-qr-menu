/**
 * Money that does not become an order is shown to the owner, once per real payment, and
 * nothing else is: a repeated webhook or a status check of the same payment is silence.
 */
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { asAdmin, errorOf, OWNER, resetDb, rpc, SERVICE } from './helpers/db.ts';
import {
  FakeHitPay,
  customerCheck,
  deliver,
  issues,
  kinds,
  logged,
  paidBody,
  place,
  reconcile,
  store
} from './helpers/hitpay-flow.ts';

let gw: FakeHitPay;
beforeEach(async () => {
  await resetDb();
  gw = new FakeHitPay();
  logged.length = 0;
});

const orderOf = async (id: string) =>
  (
    await asAdmin<{ status: string; order_no: string | null; pickup_name: string | null }>(
      `select status, order_no, pickup_name from public.orders where id = $1`,
      [id]
    )
  )[0]!;
const resolve = (id: number) => rpc(OWNER, 'resolve_payment_issue', { p_id: id });

describe('no false alarms: one payment, many messages', () => {
  it('repeated webhooks, the customer check and the owner check of ONE payment raise nothing', async () => {
    const o = await place(gw);
    const body = paidBody(o);
    gw.requests.set(o.ref, body);
    expect((await deliver(gw, body)).outcome).toBe('applied');
    expect((await deliver(gw, body)).outcome).toBe('duplicate');
    expect(await customerCheck(gw, o)).toBe('paid');
    expect(await reconcile(gw, { order_id: o.id })).toMatchObject({ state: 'paid' });
    expect(await issues()).toEqual([]);
  });

  it('status check first, webhook second (different event ids, same payment id): nothing', async () => {
    const o = await place(gw);
    const body = paidBody(o);
    gw.requests.set(o.ref, body);
    expect(await customerCheck(gw, o)).toBe('paid');
    expect((await deliver(gw, body)).outcome).toBe('already_paid');
    expect(await issues()).toEqual([]);
  });

  it('all of them at the same moment, 12 times: one paid order, one number, no issue', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDb();
      const o = await place(gw);
      const body = paidBody(o);
      gw.requests.set(o.ref, body);
      await Promise.all([
        ...Array.from({ length: 6 }, () => deliver(gw, body)),
        ...Array.from({ length: 2 }, () => customerCheck(gw, o)),
        ...Array.from({ length: 2 }, () => reconcile(gw)),
        ...Array.from({ length: 2 }, () => reconcile(gw, { order_id: o.id }))
      ]);
      expect(await orderOf(o.id)).toMatchObject({ status: 'received', order_no: 'A001' });
      expect(await asAdmin(`select last_no from private.order_counters`)).toEqual([{ last_no: 1 }]);
      expect(await issues()).toEqual([]);
    }
  });

  it('the same payment again after a cancel, a refund message or a failed message: nothing', async () => {
    const o = await place(gw);
    const body = paidBody(o);
    await deliver(gw, body);
    await deliver(gw, { ...body, status: 'failed', payments: [] }, { type: 'failed' });
    await rpc(OWNER, 'cancel_order', { p_order_id: o.id });
    await deliver(gw, body);
    body.payments[0]!.refunded_amount = o.amount;
    await deliver(gw, body);
    expect(await issues()).toEqual([]);
  });

  it('a payment without an id cannot be proven to be a second one: nothing', async () => {
    const o = await place(gw);
    expect((await deliver(gw, paidBody(o, { paymentId: null }))).outcome).toBe('applied');
    // the first message that names the payment is taken as the one that paid
    const named = paidBody(o);
    expect((await deliver(gw, named)).outcome).toBe('already_paid');
    expect(await issues()).toEqual([]);
    // from then on another id is another payment
    expect((await deliver(gw, paidBody(o))).outcome).toBe('paid_twice');
  });

  it('something else sold through the same gateway account is not our problem', async () => {
    const foreign = { ref: randomUUID(), amount: '40.00' } as never;
    const r = await deliver(gw, paidBody(foreign, { referenceNumber: 'INVOICE-17' }));
    expect(r.outcome).toBe('unknown_order');
    expect(await issues()).toEqual([]);
  });
});

describe('what the owner sees', () => {
  it('wrong amount: listed once however often it is reported, and the order stays unpaid', async () => {
    const o = await place(gw);
    const body = paidBody(o, { amount: '5.00' });
    gw.requests.set(o.ref, body);
    expect((await deliver(gw, body)).outcome).toBe('amount_mismatch');
    expect(await customerCheck(gw, o)).toBe('pending');
    await deliver(gw, body);
    const list = await issues();
    expect(list).toEqual([
      {
        id: expect.any(Number),
        kind: 'amount_mismatch',
        amount_sen: 500,
        expected_sen: 800,
        currency: 'MYR',
        order_id: o.id,
        order_no: null,
        pickup_name: 'Mei Ling',
        gateway_ref: o.ref,
        created_at: expect.any(String)
      }
    ]);
    expect(await orderOf(o.id)).toMatchObject({ status: 'awaiting_payment', order_no: null });
    // no payer data anywhere
    const stored = JSON.stringify([
      list,
      await asAdmin('select * from private.payment_issues'),
      await asAdmin('select * from public.payment_events')
    ]);
    expect(stored).not.toMatch(/payer@example|Test Payer|\+6012/);
  });

  it('payment and request amounts differ: 200 and recorded, never accepted (was: 400, lost)', async () => {
    const short = await place(gw);
    const a = paidBody(short);
    a.payments[0]!.amount = '5.00';
    expect(await deliver(gw, a)).toMatchObject({ status: 200, outcome: 'amount_mismatch' });
    // the payment itself equals the total but the request says otherwise: still not accepted
    const odd = await place(gw);
    const b = { ...paidBody(odd), amount: '5.00' };
    expect(await deliver(gw, b)).toMatchObject({ status: 200, outcome: 'amount_mismatch' });
    expect(await kinds()).toEqual(['amount_mismatch', 'amount_mismatch']);
    expect(await orderOf(odd.id)).toMatchObject({ status: 'awaiting_payment' });
    // the owner's check says the same
    gw.requests.set(odd.ref, b);
    expect(await reconcile(gw, { order_id: odd.id })).toMatchObject({ state: 'mismatch' });
    expect(await kinds()).toHaveLength(2);
  });

  it('wrong currency', async () => {
    const o = await place(gw);
    expect((await deliver(gw, paidBody(o, { currency: 'SGD' }))).outcome).toBe('currency_mismatch');
    expect(await issues()).toMatchObject([{ kind: 'currency_mismatch', currency: 'SGD' }]);
  });

  it('two genuinely different payments: paid_twice, once; the order is untouched', async () => {
    const o = await place(gw);
    await deliver(gw, paidBody(o));
    const second = paidBody(o);
    expect((await deliver(gw, second)).outcome).toBe('paid_twice');
    await deliver(gw, second);
    expect(await issues()).toMatchObject([
      { kind: 'paid_twice', order_id: o.id, order_no: 'A001', amount_sen: 800, expected_sen: 800 }
    ]);
    expect(await orderOf(o.id)).toMatchObject({ status: 'received', order_no: 'A001' });
  });

  it('two different payments racing (10 rounds): one pays, the other is always reported', async () => {
    for (let round = 0; round < 10; round++) {
      await resetDb();
      const o = await place(gw);
      const [a, b] = [paidBody(o), paidBody(o)];
      const r = await Promise.all([deliver(gw, a), deliver(gw, b), deliver(gw, a), deliver(gw, b)]);
      expect(r.filter((x) => x.outcome === 'applied')).toHaveLength(1);
      expect(await kinds()).toEqual(['paid_twice']);
    }
  });

  it('both payments in one message (webhook or status check): one pays, one is reported', async () => {
    const both = (o: Parameters<typeof paidBody>[0]) => {
      const body = paidBody(o);
      body.payments.push({ ...body.payments[0]!, id: randomUUID() });
      return body;
    };
    const o = await place(gw);
    expect((await deliver(gw, both(o))).outcome).toBe('applied');
    expect(await kinds()).toEqual(['paid_twice']);
    const o2 = await place(gw);
    gw.requests.set(o2.ref, both(o2));
    expect(await reconcile(gw)).toMatchObject({ paid: 1 });
    expect(await kinds()).toEqual(['paid_twice', 'paid_twice']);
    // the webhook of the same message later adds nothing
    await deliver(gw, gw.requests.get(o2.ref));
    expect(await kinds()).toHaveLength(2);
  });

  it('a short payment, then a full one: the order is paid and the short one stays listed', async () => {
    const o = await place(gw);
    gw.requests.set(o.ref, paidBody(o, { amount: '5.00' }));
    expect(await reconcile(gw, { order_id: o.id })).toMatchObject({ state: 'mismatch', paid: 0 });
    // the gateway now names only the good one; its status-check event id is the same
    gw.requests.set(o.ref, paidBody(o));
    await asAdmin(`update public.orders set status_checked_at = null`);
    expect(await reconcile(gw, { order_id: o.id })).toMatchObject({ state: 'paid', paid: 1 });
    expect(await kinds()).toEqual(['amount_mismatch']);
  });

  it('a second payment after the order was cancelled: paid_after_cancel', async () => {
    const o = await place(gw);
    await deliver(gw, paidBody(o));
    await rpc(OWNER, 'cancel_order', { p_order_id: o.id });
    expect((await deliver(gw, paidBody(o))).outcome).toBe('paid_after_cancel');
    expect(await issues()).toMatchObject([{ kind: 'paid_after_cancel', order_no: 'A001' }]);
    expect(await orderOf(o.id)).toMatchObject({ status: 'cancelled' });
  });

  it('unknown order: listed; an orphan payment request of one of our orders names that order', async () => {
    const gone = { ref: randomUUID(), id: randomUUID(), amount: '9.00' } as never;
    await deliver(gw, paidBody(gone));
    const o = await place(gw);
    await deliver(gw, paidBody({ ...o, ref: randomUUID() }));
    expect(await issues()).toMatchObject([
      { kind: 'unknown_order', order_id: o.id, pickup_name: 'Mei Ling', expected_sen: 800 },
      { kind: 'unknown_order', order_id: null, amount_sen: 900, expected_sen: null }
    ]);
    expect(await orderOf(o.id)).toMatchObject({ status: 'awaiting_payment' });
  });

  it('resolve removes it for good, also when the gateway repeats itself; unknown ids are refused', async () => {
    const o = await place(gw);
    const body = paidBody(o, { amount: '5.00' });
    await deliver(gw, body);
    const [i] = await issues();
    await resolve(i!.id);
    await resolve(i!.id); // a second tap is fine
    await deliver(gw, body);
    gw.requests.set(o.ref, body);
    await reconcile(gw, { order_id: o.id });
    expect(await issues()).toEqual([]);
    expect(await errorOf(resolve(999_999))).toMatchObject({
      hint: 'order_error',
      message: 'invalid_transition'
    });
  });

  it('shows the newest 50', async () => {
    await asAdmin(`
      insert into private.payment_issues (kind, provider, payment_key, amount_sen, created_at)
      select 'unknown_order', 'mock', 'p' || g, g, now() - make_interval(mins => g)
        from generate_series(1, 60) g`);
    const list = await issues();
    expect(list.map((i) => i.amount_sen)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });
});

describe('a payment for an order whose name is already gone (security L2)', () => {
  it('is accepted instead of failing with 500 for ever', async () => {
    const o = await place(gw);
    await deliver(gw, paidBody(o, { amount: '5.00' }));
    await asAdmin(
      `update public.orders set status = 'expired', created_at = now() - interval '91 days',
              expires_at = now() - interval '91 days'`
    );
    await asAdmin(`select private.purge_expired_orders(), private.anonymise_finished_orders()`);
    expect(await orderOf(o.id)).toMatchObject({ status: 'expired', pickup_name: null });
    expect(await deliver(gw, paidBody(o))).toMatchObject({ status: 200, outcome: 'applied' });
    expect(await orderOf(o.id)).toEqual({
      status: 'received',
      order_no: 'A001',
      pickup_name: null
    });
  });
});

describe('refused webhooks (wrong secret)', () => {
  const WRONG = { salt: 'some-other-salt-0123456789' };
  const refusedStamps = () =>
    asAdmin(`select 1 from public.orders where webhook_refused_at is not null`);

  it('one alarm once the gateway confirms the money, however many orders are affected', async () => {
    const a = await place(gw);
    const b = await place(gw);
    for (const o of [a, b]) {
      const body = paidBody(o);
      gw.requests.set(o.ref, body);
      for (let i = 0; i < 3; i++) expect((await deliver(gw, body, WRONG)).status).toBe(401);
    }
    expect(await issues()).toEqual([]); // not proven yet: a stranger can send this too
    expect(await reconcile(gw)).toEqual({ status: 200, checked: 2, paid: 2 });
    expect(await issues()).toEqual([
      {
        id: expect.any(Number),
        kind: 'webhook_refused',
        amount_sen: null,
        expected_sen: null,
        currency: null,
        order_id: null,
        order_no: null,
        pickup_name: null,
        gateway_ref: null,
        created_at: expect.any(String)
      }
    ]);
  });

  it('also when the customer check found the money before the refused message came', async () => {
    const o = await place(gw);
    const body = paidBody(o);
    gw.requests.set(o.ref, body);
    expect(await customerCheck(gw, o)).toBe('paid');
    await deliver(gw, body, WRONG);
    expect(await kinds()).toEqual(['webhook_refused']);
  });

  it('after "resolved" the same old orders stay quiet; a newly affected order raises it again', async () => {
    const o = await place(gw);
    const body = paidBody(o);
    gw.requests.set(o.ref, body);
    await deliver(gw, body, WRONG);
    await reconcile(gw);
    await resolve((await issues())[0]!.id);
    await deliver(gw, body, WRONG); // the gateway retries
    expect(await issues()).toEqual([]);
    const o2 = await place(gw);
    gw.requests.set(o2.ref, paidBody(o2));
    await deliver(gw, gw.requests.get(o2.ref), WRONG);
    await reconcile(gw);
    expect(await kinds()).toEqual(['webhook_refused']);
  });

  it('closes itself when a correctly signed message about that order gets through', async () => {
    const o = await place(gw);
    const body = paidBody(o);
    gw.requests.set(o.ref, body);
    await deliver(gw, body, WRONG);
    await reconcile(gw);
    expect(await kinds()).toEqual(['webhook_refused']);
    expect((await deliver(gw, body)).outcome).toBe('already_paid');
    expect(await issues()).toEqual([]);
  });

  it('500 junk messages: no alarm, no rows, not even a counter', async () => {
    await place(gw);
    const tables = ['public.payment_events', 'private.payment_issues', 'private.rate_limits'];
    const size = async () => {
      const out: Record<string, unknown> = {};
      for (const t of tables) out[t] = await asAdmin(`select count(*) as n from ${t}`);
      return out;
    };
    const before = await size();
    for (let i = 0; i < 500; i++) {
      const junk =
        i % 3 === 0
          ? 'not json'
          : JSON.stringify(paidBody({ ref: randomUUID(), amount: '9.00' } as never));
      const r = await deliver(gw, junk, i % 2 ? WRONG : { headers: new Headers() });
      expect(r.status).toBe(401);
    }
    expect(await size()).toEqual(before);
    expect(await refusedStamps()).toEqual([]);
    expect(await issues()).toEqual([]);
  });

  it('a customer forging messages about their own order raises nothing, paid or not', async () => {
    const o = await place(gw);
    for (let i = 0; i < 20; i++) await deliver(gw, paidBody(o), WRONG);
    expect(await refusedStamps()).toHaveLength(1); // one timestamp, not 20
    await reconcile(gw); // the gateway says: pending
    expect(await issues()).toEqual([]);
    expect((await deliver(gw, paidBody(o))).outcome).toBe('applied'); // the real webhook works
    await deliver(gw, paidBody(o), WRONG);
    expect(await issues()).toEqual([]);
  });

  it('forged for the first time after the real webhook paid the order: nothing', async () => {
    const o = await place(gw);
    expect((await deliver(gw, paidBody(o))).outcome).toBe('applied');
    await deliver(gw, paidBody(o), WRONG);
    expect(await issues()).toEqual([]);
  });

  it('a signed message we cannot read is refused (400) and shown: only the gateway can sign', async () => {
    const o = await place(gw);
    const r = await deliver(gw, paidBody(o, { amount: '8.005' }));
    expect(r).toMatchObject({ status: 400, error: 'invalid_event' });
    await deliver(gw, paidBody(o, { amount: '8.005' }));
    expect(await kinds()).toEqual(['webhook_refused']);
  });

  it('the log says it was refused, without secrets, signature or payload', async () => {
    const o = await place(gw);
    await deliver(gw, paidBody(o), WRONG);
    await deliver(gw, 'junk', WRONG);
    expect(logged).toHaveLength(2);
    expect(logged[0]).toMatch(/refused: invalid_signature .*one of our orders: true/);
    expect(logged[1]).toMatch(/refused: invalid_signature .*one of our orders: false/);
    expect(logged.join('\n')).not.toMatch(/salt|Payer|@example|\+6012|[0-9a-f]{32}/i);
    expect(logged.join('\n')).not.toContain(o.ref);
  });

  it('a database failure while noting it still answers 401', async () => {
    const o = await place(gw);
    const broken = { ...store, noteRefusedWebhook: () => Promise.reject(new Error('db down')) };
    expect((await deliver(gw, paidBody(o), { ...WRONG, store: broken })).status).toBe(401);
  });
});

describe('a database failure must make the gateway try again', () => {
  it('answers 500 (never 200) and the retry then pays the order', async () => {
    const o = await place(gw);
    const body = paidBody(o);
    const broken = { ...store, applyPaymentEvent: () => Promise.reject(new Error('db down')) };
    expect(await deliver(gw, body, { store: broken })).toEqual({
      status: 500,
      error: 'internal_error'
    });
    expect(await orderOf(o.id)).toMatchObject({ status: 'awaiting_payment' });
    expect((await deliver(gw, body)).outcome).toBe('applied');
  });

  it('also when only the second payment of a message could not be stored', async () => {
    const o = await place(gw);
    const body = paidBody(o);
    body.payments.push({ ...body.payments[0]!, id: randomUUID() });
    let n = 0;
    const flaky = {
      ...store,
      applyPaymentEvent: (...a: Parameters<typeof store.applyPaymentEvent>) =>
        n++ === 0 ? store.applyPaymentEvent(...a) : Promise.reject(new Error('db down'))
    };
    expect((await deliver(gw, body, { store: flaky })).status).toBe(500);
    expect((await deliver(gw, body)).status).toBe(200);
    expect(await kinds()).toEqual(['paid_twice']);
  });
});

describe('a function deployed before the migration', () => {
  it('still works: the payment id is taken from the redacted payload', async () => {
    const o = await place(gw);
    const old = (id: string, pay: string) =>
      rpc<{ outcome: string }>(SERVICE, 'apply_payment_event', {
        p_provider: 'hitpay',
        p_event_id: id,
        p_event_type: 'payment.paid',
        p_gateway_ref: o.ref,
        p_amount_sen: 800,
        p_currency: 'MYR',
        p_raw: { payment_id: pay }
      });
    expect((await old('e1', 'P1')).outcome).toBe('applied');
    expect((await old('e2', 'P1')).outcome).toBe('already_paid');
    expect((await old('e3', 'P2')).outcome).toBe('paid_twice');
  });
});
