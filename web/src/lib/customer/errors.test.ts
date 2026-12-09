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
});
