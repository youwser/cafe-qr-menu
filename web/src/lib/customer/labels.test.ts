import { describe, expect, it } from 'vitest';
import { addedMessage } from './labels.ts';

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
