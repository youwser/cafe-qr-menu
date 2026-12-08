import { describe, expect, it } from 'vitest';
import { ageLabel, businessDate, clockTime, hourOf, methodShort, optionSummary } from './format.ts';

describe('business time zone helpers', () => {
  it('business day follows Asia/Kuala_Lumpur, not UTC', () => {
    // 2030-01-01 15:59Z = 23:59 MYT ; 16:01Z = 00:01 MYT next day
    expect(businessDate('2030-01-01T15:59:00Z')).toBe('2030-01-01');
    expect(businessDate('2030-01-01T16:01:00Z')).toBe('2030-01-02');
    expect(clockTime('2030-01-01T16:01:00Z')).toBe('00:01');
    expect(hourOf('2030-01-02T01:30:00Z')).toBe(9);
  });

  it('age labels', () => {
    const now = Date.parse('2030-01-01T10:00:00Z');
    expect(ageLabel('2030-01-01T09:59:30Z', now)).toBe('just now');
    expect(ageLabel('2030-01-01T09:53:00Z', now)).toBe('7 min ago');
    expect(ageLabel('2030-01-01T08:55:00Z', now)).toBe('1 h 5 min ago');
    expect(ageLabel('2030-01-01T10:05:00Z', now)).toBe('just now'); // clock skew
  });
});

describe('optionSummary', () => {
  it('shows temperature always, other defaults only in full mode', () => {
    const o = { temp: 'hot', size: 'regular', sugar: 100 } as const;
    expect(optionSummary(o)).toBe('Hot');
    expect(optionSummary(o, { full: true })).toBe('Hot · Regular · Sugar 100%');
  });
  it('lists changes and extras', () => {
    expect(
      optionSummary({ temp: 'iced', size: 'large', sugar: 50, extras: ['extra_shot', 'oat_milk'] })
    ).toBe('Iced · Large · Sugar 50% · + Extra shot · + Oat milk');
    expect(optionSummary({ sugar: 0 }, { icedOnly: true })).toBe('Iced · Sugar 0%');
    expect(optionSummary({})).toBe('');
    expect(optionSummary({ extras: ['mystery'] })).toBe('+ mystery');
  });
  it('payment method short labels', () => {
    expect([methodShort('tng'), methodShort('fpx'), methodShort('cash')]).toEqual([
      'TNG',
      'FPX',
      'Cash'
    ]);
  });
});
