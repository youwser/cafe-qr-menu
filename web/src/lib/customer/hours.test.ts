import { describe, expect, it } from 'vitest';
import { openState, type OnlineHours } from './hours.ts';

const TZ = 'Asia/Kuala_Lumpur';
const day = { open: '08:00', close: '14:00' };
// Monday to Saturday; Sunday closed
const hours: OnlineHours = { 1: day, 2: day, 3: day, 4: day, 5: day, 6: day, 7: null };
/** 2026-12-28 is a Monday. */
const at = (date: string, time: string) => Date.parse(`${date}T${time}:00+08:00`);

describe('openState', () => {
  it('is always open without a schedule', () => {
    expect(openState(null, at('2026-12-28', '03:00'), TZ)).toEqual({ open: true });
    expect(openState(undefined, at('2026-12-28', '03:00'), TZ)).toEqual({ open: true });
  });
  it('opens at the opening minute and closes at the closing minute', () => {
    expect(openState(hours, at('2026-12-28', '08:00'), TZ).open).toBe(true);
    expect(openState(hours, at('2026-12-28', '13:59'), TZ).open).toBe(true);
    expect(openState(hours, at('2026-12-28', '14:00'), TZ).open).toBe(false);
  });
  it('says when it opens next: today, tomorrow or a weekday', () => {
    expect(openState(hours, at('2026-12-28', '07:00'), TZ)).toEqual({
      open: false,
      next: { inDays: 0, weekday: 1, time: '08:00' }
    });
    expect(openState(hours, at('2026-12-28', '20:00'), TZ)).toEqual({
      open: false,
      next: { inDays: 1, weekday: 2, time: '08:00' }
    });
    expect(openState(hours, at('2027-01-02', '15:00'), TZ)).toEqual({
      open: false,
      next: { inDays: 2, weekday: 1, time: '08:00' }
    });
  });
  it('wraps a whole week, and copes with every day closed', () => {
    const mondayOnly: OnlineHours = { 1: day };
    expect(openState(mondayOnly, at('2026-12-28', '15:00'), TZ)).toEqual({
      open: false,
      next: { inDays: 7, weekday: 1, time: '08:00' }
    });
    expect(openState({}, at('2026-12-28', '10:00'), TZ)).toEqual({ open: false, next: null });
  });
});
