import { describe, expect, it } from 'vitest';
import { MOCK_SIGNATURE_HEADER, MockProvider, signMockPayload } from './mock.ts';

const SECRET = 's'.repeat(40);
const NOW = 1_800_000_000_000;
const p = new MockProvider({ secret: SECRET, siteUrl: 'https://site.test/', now: () => NOW });

const headers = (v: string) => new Headers({ [MOCK_SIGNATURE_HEADER]: v });

describe('MockProvider', () => {
  it('requires a strong secret', () => {
    expect(() => new MockProvider({ secret: 'short', siteUrl: 'x' })).toThrow();
  });

  it('createPayment returns a random ref and a same-site redirect with only the return path', async () => {
    const input = {
      orderId: 'o1',
      amountSen: 1200,
      currency: 'MYR' as const,
      method: 'tng' as const,
      description: 'Takeaway order',
      returnUrl: 'https://site.test/order/abc',
      webhookUrl: 'https://fn.test/payment-webhook',
      expiresAt: new Date(NOW)
    };
    const a = await p.createPayment(input);
    const b = await p.createPayment(input);
    expect(a.gatewayRef).toMatch(/^mock_[0-9a-f]{32}$/);
    expect(a.gatewayRef).not.toBe(b.gatewayRef);
    expect(a.redirectUrl).toBe(`https://site.test/pay/mock/${a.gatewayRef}?return=%2Forder%2Fabc`);
  });

  it('verifies valid signatures and rejects tampering, wrong secret, stale/future timestamps', async () => {
    const body = '{"id":"evt_1"}';
    const ts = NOW / 1000;
    expect(await p.verifyWebhook(body, headers(await signMockPayload(SECRET, body, ts)))).toBe(
      true
    );
    expect(
      await p.verifyWebhook(body + ' ', headers(await signMockPayload(SECRET, body, ts)))
    ).toBe(false);
    expect(
      await p.verifyWebhook(body, headers(await signMockPayload('w'.repeat(40), body, ts)))
    ).toBe(false);
    expect(
      await p.verifyWebhook(body, headers(await signMockPayload(SECRET, body, ts - 301)))
    ).toBe(false);
    expect(
      await p.verifyWebhook(body, headers(await signMockPayload(SECRET, body, ts + 301)))
    ).toBe(false);
    expect(await p.verifyWebhook(body, new Headers())).toBe(false);
    expect(await p.verifyWebhook(body, headers('garbage'))).toBe(false);
  });

  it('parseEvent validates shape', () => {
    const e = p.parseEvent(
      JSON.stringify({
        id: 'evt_1',
        type: 'payment.paid',
        created: 1,
        data: { ref: 'mock_x', amount_sen: 1200, currency: 'MYR' }
      })
    );
    expect(e).toMatchObject({
      eventId: 'evt_1',
      type: 'payment.paid',
      gatewayRef: 'mock_x',
      amountSen: 1200,
      currency: 'MYR'
    });
    expect(
      p.parseEvent(
        JSON.stringify({
          id: 'e',
          type: 'refund',
          created: 1,
          data: { ref: 'r', amount_sen: 1, currency: 'MYR' }
        })
      ).type
    ).toBe('payment.other');
    expect(() =>
      p.parseEvent(
        JSON.stringify({
          id: 'e',
          type: 'payment.paid',
          data: { ref: 'r', amount_sen: 1.5, currency: 'MYR' }
        })
      )
    ).toThrow();
  });
});

describe('parseEvent privacy', () => {
  it('raw keeps only allowlisted keys; status is taken from the event', () => {
    const p = new MockProvider({ secret: 's'.repeat(32), siteUrl: 'https://x.test' });
    const ev = p.parseEvent(
      JSON.stringify({
        id: 'evt_1',
        type: 'payment.paid',
        created: 1,
        customer_name: 'Tan Ah Kow',
        data: {
          ref: 'mock_1',
          amount_sen: 100,
          currency: 'MYR',
          email: 'payer@example.test',
          client: { phone: '+60123456789' }
        }
      })
    );
    expect(ev.status).toBe('paid');
    expect(ev.raw).toEqual({
      id: 'evt_1',
      type: 'payment.paid',
      created: 1,
      data: { ref: 'mock_1', amount_sen: 100, currency: 'MYR' }
    });
  });
});

describe('redactPayload', () => {
  it('keeps allowlisted scalars, one data level, nothing else', async () => {
    const { redactPayload } = await import('./redact.ts');
    expect(
      redactPayload({
        id: 'x',
        status: 'paid',
        name: 'n',
        data: { id: 'y', data: { id: 'too deep' }, amount: 5, list: [1, 2], payer: { id: 'p' } },
        amount: { nested: true }
      })
    ).toEqual({ id: 'x', status: 'paid', data: { id: 'y', amount: 5 } });
    expect(redactPayload(null)).toEqual({});
    expect(redactPayload([1])).toEqual({});
  });
});

describe('MockProvider.getPaymentStatus (webhook-miss fallback, demo/tests)', () => {
  const ref = `mock_${'a'.repeat(32)}`;
  it('without a lookup every payment reads as pending', async () => {
    expect(await p.getPaymentStatus(ref)).toMatchObject({
      type: 'payment.other',
      status: 'pending'
    });
  });

  it('with a lookup: paid -> a paid event keyed status-check:<ref>; failed / unknown map through', async () => {
    const seen: string[] = [];
    const q = new MockProvider({
      secret: SECRET,
      siteUrl: 'https://site.test',
      statusLookup: (r) => {
        seen.push(r);
        return Promise.resolve(
          r === ref ? { status: 'paid' as const, amountSen: 1200, currency: 'MYR' } : null
        );
      }
    });
    expect(await q.getPaymentStatus(ref)).toMatchObject({
      eventId: `status-check:${ref}`,
      type: 'payment.paid',
      gatewayRef: ref,
      amountSen: 1200,
      currency: 'MYR',
      status: 'paid'
    });
    expect(await q.getPaymentStatus(`mock_${'b'.repeat(32)}`)).toBeNull();
    await expect(q.getPaymentStatus('not-a-ref')).rejects.toThrow();
    expect(seen).toEqual([ref, `mock_${'b'.repeat(32)}`]);
  });
});
