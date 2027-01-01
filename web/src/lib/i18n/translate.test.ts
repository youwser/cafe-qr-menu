import { describe, expect, it } from 'vitest';
import { en as customerText } from './en.ts';
import { enStaff } from './en-staff.ts';
import { pluralKey, translate } from './translate.ts';

const en = { ...customerText, ...enStaff };

describe('translate', () => {
  it('interpolates placeholders', () => {
    expect(translate(en, en, 'cart.pay', { price: 'RM 12.00', method: 'DuitNow' })).toBe(
      'Pay RM 12.00 · DuitNow'
    );
  });
  it('leaves unknown placeholders intact', () => {
    expect(translate(en, en, 'cart.pay', {})).toBe('Pay {price} · {method}');
  });
  it('falls back to English for missing keys in another locale', () => {
    const zh = { 'cart.title': '您的订单' };
    expect(translate(zh, en, 'cart.title')).toBe('您的订单');
    expect(translate(zh, en, 'cart.empty')).toBe('Your order is empty');
  });
  it('plural keys', () => {
    expect(pluralKey('cart.items', 1)).toBe('cart.items.one');
    expect(pluralKey('cart.items', 3)).toBe('cart.items.other');
  });
  it('every status has a label and message', () => {
    for (const s of [
      'awaiting_payment',
      'received',
      'preparing',
      'ready',
      'collected',
      'expired',
      'cancelled'
    ] as const) {
      expect(en[`status.${s}`]).toBeTruthy();
      expect(en[`statusMsg.${s}`]).toBeTruthy();
    }
  });
  it('Ready / collected wording suits hot and iced drinks alike', () => {
    for (const k of ['order.readyEnjoy', 'now.ready', 'statusMsg.ready', 'now.collected'] as const)
      expect(en[k]).not.toMatch(/warm|hot|cold|iced/i);
    expect(en['order.readyEnjoy']).toBe('It’s ready, {name}. Enjoy!');
  });
  it('the Ready column button says what it does', () => {
    expect(en['board.advance.ready']).toBe('Mark collected');
  });
});
