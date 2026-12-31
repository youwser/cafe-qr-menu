import { describe, expect, it } from 'vitest';
import { closedByHours, hoursProblem, neverOpen } from './hours.ts';

// 2030-03-04 is a Monday; Kuala Lumpur is UTC+8.
const at = (hhmm: string) => Date.parse(`2030-03-04T${hhmm}:00+08:00`);
const hours = { '1': { open: '08:00', close: '14:00' }, '2': null };

describe('online opening hours', () => {
  it('no schedule: never closed by hours', () => {
    expect(closedByHours(null, at('03:00'), 'Asia/Kuala_Lumpur')).toBe(false);
    expect(closedByHours(undefined, at('03:00'), 'Asia/Kuala_Lumpur')).toBe(false);
  });
  it('open from the opening minute up to the closing minute, shop time', () => {
    expect(closedByHours(hours, at('07:59'), 'Asia/Kuala_Lumpur')).toBe(true);
    expect(closedByHours(hours, at('08:00'), 'Asia/Kuala_Lumpur')).toBe(false);
    expect(closedByHours(hours, at('13:59'), 'Asia/Kuala_Lumpur')).toBe(false);
    expect(closedByHours(hours, at('14:00'), 'Asia/Kuala_Lumpur')).toBe(true);
  });
  it('a closed or missing day is closed', () => {
    expect(closedByHours(hours, at('09:00') + 86_400_000, 'Asia/Kuala_Lumpur')).toBe(true);
    expect(closedByHours(hours, at('09:00') + 2 * 86_400_000, 'Asia/Kuala_Lumpur')).toBe(true);
  });
  it('knows a schedule with every day closed', () => {
    const none = { '1': null, '2': null, '3': null, '4': null, '5': null, '6': null, '7': null };
    expect(neverOpen(none)).toBe(true);
    expect(neverOpen({ ...none, '6': { open: '08:00', close: '12:00' } })).toBe(false);
    expect(neverOpen(null)).toBe(false);
  });
  it('closing must be after opening', () => {
    expect(hoursProblem({ '1': { open: '08:00', close: '14:00' } })).toBeNull();
    expect(hoursProblem({ '3': { open: '14:00', close: '08:00' } })).toBe('3');
    expect(hoursProblem({ '5': { open: '', close: '08:00' } })).toBe('5');
  });
});
