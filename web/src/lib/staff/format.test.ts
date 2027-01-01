import { describe, expect, it } from 'vitest';
import {
  AGE_LATE_MIN,
  AGE_WARN_MIN,
  ageLabel,
  ageLevel,
  waitLabel,
  businessDate,
  clock12,
  clockTime,
  hourLabel,
  hourOf,
  methodShort,
  optionSummary
} from './format.ts';

describe('business time zone helpers', () => {
  it('business day follows Asia/Kuala_Lumpur, not UTC', () => {
    // 2030-01-01 15:59Z = 23:59 MYT ; 16:01Z = 00:01 MYT next day
    expect(businessDate('2030-01-01T15:59:00Z')).toBe('2030-01-01');
    expect(businessDate('2030-01-01T16:01:00Z')).toBe('2030-01-02');
    expect(clockTime('2030-01-01T16:01:00Z')).toBe('00:01');
    expect(hourOf('2030-01-02T01:30:00Z')).toBe(9);
  });

  it('12-hour clock and hour labels for the staff screens', () => {
    expect(clock12('2030-01-01T16:01:00Z')).toBe('12:01 am');
    expect(clock12('2030-01-02T02:42:00Z')).toBe('10:42 am');
    expect(clock12('2030-01-02T04:05:00Z')).toBe('12:05 pm');
    expect(clock12('2030-01-02T09:30:00Z')).toBe('5:30 pm');
    expect(hourLabel(8)).toBe('8 am');
    expect(hourLabel(12)).toBe('12 pm');
    expect(hourLabel(17)).toBe('5 pm');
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
    expect(optionSummary(o, { full: true })).toBe('Hot · Regular · Normal sugar');
  });
  it('lists changes and extras', () => {
    expect(
      optionSummary({ temp: 'iced', size: 'large', sugar: 50, extras: ['extra_shot', 'oat_milk'] })
    ).toBe('Iced · Large · Less sugar · + Extra shot · + Oat milk');
    expect(optionSummary({ sugar: 0 }, { icedOnly: true })).toBe('Iced · No sugar');
    expect(optionSummary({})).toBe('');
    expect(optionSummary({ extras: ['mystery'] })).toBe('+ mystery');
  });
  it('payment method short labels', () => {
    expect([methodShort('tng'), methodShort('duitnow'), methodShort('cash')]).toEqual([
      'TNG',
      'DuitNow',
      'Cash'
    ]);
  });
});

describe('waiting time on board cards (Q12)', () => {
  const paid = '2030-01-01T10:00:00Z';
  const at = (min: number) => Date.parse(paid) + min * 60_000;
  it('amber from 5 min, red from 10 min (configurable constants)', () => {
    expect([AGE_WARN_MIN, AGE_LATE_MIN]).toEqual([5, 10]);
    expect(ageLevel(paid, at(4.9))).toBe('ok');
    expect(ageLevel(paid, at(5))).toBe('warn');
    expect(ageLevel(paid, at(9.9))).toBe('warn');
    expect(ageLevel(paid, at(10))).toBe('late');
  });
  it('says it in words, not colour alone', () => {
    expect(waitLabel(paid, at(2))).toBe('2 min ago');
    expect(waitLabel(paid, at(6))).toBe('6 min · waiting');
    expect(waitLabel(paid, at(12))).toBe('12 min · late');
    expect(waitLabel(paid, at(75))).toBe('1 h 15 min · late');
  });
});
