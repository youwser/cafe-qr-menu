import { describe, expect, it } from 'vitest';
import { ApiError } from '#lib/api/public.ts';
import { describeCheckoutError } from './errors.ts';

const d = (code: string, detail?: string, status = 400) =>
  describeCheckoutError(new ApiError(status, code, detail));

describe('checkout errors', () => {
  it('sold out / unavailable point at the item and refresh the menu', () => {
    expect(d('item_sold_out', 'latte', 409)).toMatchObject({
      key: 'checkout.soldOut',
      itemId: 'latte',
      refreshMenu: true,
      retryable: false
    });
    expect(d('unknown_item', 'line 3')).toMatchObject({
      key: 'checkout.unavailable',
      lineIndex: 2
    });
  });

  it('paused, rate limit, name and note', () => {
    expect(d('online_paused', undefined, 409)).toMatchObject({
      key: 'menu.paused',
      refreshMenu: true
    });
    expect(d('rate_limited', undefined, 429).key).toBe('checkout.rateLimited');
    expect(d('invalid_name').field).toBe('name');
    expect(d('invalid_note').field).toBe('note');
    expect(d('invalid_note', 'line 2')).toMatchObject({ key: 'checkout.invalid', lineIndex: 1 });
  });

  it('transport problems are retryable', () => {
    expect(d('network', undefined, 0)).toMatchObject({ key: 'checkout.network', retryable: true });
    expect(d('payment_unavailable', undefined, 502).retryable).toBe(true);
    expect(describeCheckoutError(new TypeError('x')).retryable).toBe(true);
    expect(d('something_new').key).toBe('checkout.generic');
  });

  it('the whole shop is busy (SEC-01 cap): a friendly "try again in a minute" (Q16b)', async () => {
    expect(d('busy', undefined, 503)).toMatchObject({ key: 'checkout.busy', retryable: true });
    const { en } = await import('#lib/i18n/en.ts');
    expect(en['checkout.busy']).toMatch(/very busy.*try again in a minute/i);
  });

  it('SR-01: a payment still being prepared is retried with the same checkout id', () => {
    expect(d('payment_pending', undefined, 409)).toMatchObject({
      key: 'checkout.paymentPending',
      retryable: true,
      sameAttempt: true
    });
  });

  it('SR-01: an expired checkout starts a new one on the next tap', () => {
    expect(d('order_expired', undefined, 409)).toMatchObject({
      key: 'checkout.expired',
      retryable: true,
      newAttempt: true
    });
  });

  it('RT-02: a failed or unavailable robot check is a friendly retry', () => {
    for (const code of ['captcha_failed', 'captcha_unavailable']) {
      expect(d(code, undefined, 403)).toMatchObject({
        key: 'checkout.captcha',
        retryable: true
      });
    }
  });
});

describe('limits and hours from the server', () => {
  it('says plainly when too many orders are still unpaid', () => {
    const p = describeCheckoutError(new ApiError(429, 'rate_limited', 'open_orders'));
    expect(p.key).toBe('checkout.openOrders');
    expect(describeCheckoutError(new ApiError(429, 'rate_limited')).key).toBe(
      'checkout.rateLimited'
    );
  });
  it('knows the shop is closed', () => {
    const p = describeCheckoutError(new ApiError(409, 'shop_closed'));
    expect(p).toMatchObject({ key: 'checkout.closed', refreshMenu: true });
  });
});
