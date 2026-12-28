/**
 * Turns a create-order failure into something the customer can act on.
 * Codes come from the Edge Function ({ error, detail }) — ORDER_ERROR_CODES plus
 * transport-level ones (network, payment_unavailable, rate limit, ...).
 */
import { ApiError } from '#lib/api/public.ts';
import { isOrderErrorCode } from '#lib/shared.ts';
import type { MessageKey } from '#lib/i18n/en.ts';

export interface CheckoutProblem {
  key: MessageKey;
  /** Item id (sold out / unavailable) whose cart line should be flagged. */
  itemId?: string;
  /** 0-based cart line index the server complained about ("line 3"). */
  lineIndex?: number;
  /** Form field to focus. */
  field?: 'name' | 'note';
  /** Reload the menu (sold-out flags, pause state, options). */
  refreshMenu: boolean;
  /** The same request may succeed if simply tried again. */
  retryable: boolean;
  /** SR-01: retry automatically, soon, with the SAME checkout id (payment being prepared). */
  sameAttempt?: boolean;
  /** SR-01: that checkout can no longer be paid: the next tap must use a NEW checkout id. */
  newAttempt?: boolean;
}

function lineIndexOf(detail: string | undefined): number | undefined {
  const m = /^line (\d+)/.exec(detail ?? '');
  return m ? Number(m[1]) - 1 : undefined;
}

export function describeCheckoutError(e: unknown): CheckoutProblem {
  const base = { refreshMenu: false, retryable: false };
  if (!(e instanceof ApiError)) return { ...base, key: 'checkout.generic', retryable: true };

  const code = e.code;
  switch (code) {
    case 'network':
      return { ...base, key: 'checkout.network', retryable: true };
    case 'not_configured':
      return { ...base, key: 'app.notConfigured' };
    case 'payment_unavailable':
    case 'internal_error':
      return { ...base, key: 'checkout.paymentUnavailable', retryable: true };
    case 'payment_pending':
      return { ...base, key: 'checkout.paymentPending', retryable: true, sameAttempt: true };
    case 'order_expired':
      return { ...base, key: 'checkout.expired', retryable: true, newAttempt: true };
    case 'captcha_failed':
    case 'captcha_unavailable':
      return { ...base, key: 'checkout.captcha', retryable: true };
    case 'rate_limited':
      // "open_orders": too many of this phone's (or network's) orders are still unpaid
      return {
        ...base,
        key: e.detail === 'open_orders' ? 'checkout.openOrders' : 'checkout.rateLimited'
      };
    case 'busy':
      return { ...base, key: 'checkout.busy', retryable: true };
    case 'shop_closed':
      return { ...base, key: 'checkout.closed', refreshMenu: true };
    case 'online_paused':
      return { ...base, key: 'menu.paused', refreshMenu: true };
    case 'item_sold_out':
      return { ...base, key: 'checkout.soldOut', itemId: e.detail, refreshMenu: true };
    case 'item_unavailable':
      return { ...base, key: 'checkout.unavailable', itemId: e.detail, refreshMenu: true };
    case 'unknown_item':
      return {
        ...base,
        key: 'checkout.unavailable',
        lineIndex: lineIndexOf(e.detail),
        refreshMenu: true
      };
    case 'invalid_name':
      return { ...base, key: 'cart.nameError', field: 'name' };
    case 'invalid_note':
      // "line N" = an item note; no detail = the barista note.
      return lineIndexOf(e.detail) === undefined
        ? { ...base, key: 'checkout.noteTooLong', field: 'note' }
        : { ...base, key: 'checkout.invalid', lineIndex: lineIndexOf(e.detail) };
    case 'too_many_lines':
    case 'invalid_qty':
      return { ...base, key: 'checkout.limit', lineIndex: lineIndexOf(e.detail) };
    default:
      if (isOrderErrorCode(code)) {
        return {
          ...base,
          key: 'checkout.invalid',
          lineIndex: lineIndexOf(e.detail),
          refreshMenu: true
        };
      }
      return { ...base, key: 'checkout.generic', retryable: true };
  }
}
