import { describe, expect, it } from 'vitest';
import { ORDER_STATUSES } from '#lib/status.ts';
import { addedMessage, defaultsSummary, statusAnnouncement } from './labels.ts';

describe('addedMessage (toast after adding to the order)', () => {
  it('names the item and the choices that differ from the default', () => {
    expect(addedMessage('Latte', 1, { temp: 'iced', size: 'large', sugar: 100 })).toBe(
      'Added Latte · Iced, Large'
    );
  });
  it('shows the quantity when more than one', () => {
    expect(addedMessage('Latte', 2, { temp: 'hot', size: 'regular', sugar: 50 })).toBe(
      'Added 2 × Latte · Hot, Less sugar'
    );
  });
  it('is just the name for items without options', () => {
    expect(addedMessage('Butter Croissant', 1, {})).toBe('Added Butter Croissant');
  });
});

describe('statusAnnouncement (the one live-region line on the status page)', () => {
  it('names each status exactly once ("Ready! …", not "Ready. Ready! …")', () => {
    const word = {
      awaiting_payment: /payment/gi,
      received: /received/gi,
      preparing: /preparing/gi,
      ready: /ready/gi,
      collected: /collected/gi,
      expired: /expired/gi,
      cancelled: /cancelled/gi
    } as const;
    for (const s of ORDER_STATUSES) {
      const text = statusAnnouncement(s);
      expect(text.match(word[s])?.length ?? 0, text).toBe(1);
    }
  });
  it('keeps the full message', () => {
    expect(statusAnnouncement('ready')).toBe('Ready! Please collect at the truck.');
    expect(statusAnnouncement('collected')).toBe('Collected. Enjoy, and thank you.');
    expect(statusAnnouncement('preparing')).toBe(
      'Preparing. Your order is being made. Keep this page open; we’ll show Ready here.'
    );
  });
});

describe('defaultsSummary (what one-tap Add gives, under the Popular card price)', () => {
  const drink = { has_temp: true, iced_only: false, has_size: true, has_sugar: true };
  it('names temperature and size', () => {
    expect(defaultsSummary(drink)).toBe('Hot · Regular');
  });
  it('an iced-only drink is iced', () => {
    expect(defaultsSummary({ ...drink, has_temp: false, iced_only: true })).toBe('Iced · Regular');
  });
  it('only what the item has', () => {
    expect(defaultsSummary({ ...drink, has_size: false })).toBe('Hot');
  });
  it('is empty for items without temperature or size', () => {
    expect(defaultsSummary({ has_temp: false, iced_only: false, has_size: false })).toBe('');
  });
});
