import { describe, expect, it } from 'vitest';
import { offlineDue, repeatDue } from './alerts.ts';

describe('alert timing', () => {
  it('repeats a new-order sound every 20 s, then every minute after 3 minutes', () => {
    expect(repeatDue(19_000, 0, 0)).toBe(false);
    expect(repeatDue(20_000, 0, 0)).toBe(true);
    expect(repeatDue(200_000, 0, 180_000)).toBe(false);
    expect(repeatDue(240_000, 0, 180_000)).toBe(true);
  });
  it('sounds offline only after 15 s, then every 30 s', () => {
    expect(offlineDue(14_000, 0, null)).toBe(false);
    expect(offlineDue(15_000, 0, null)).toBe(true);
    expect(offlineDue(40_000, 0, 15_000)).toBe(false);
    expect(offlineDue(45_000, 0, 15_000)).toBe(true);
  });
});
