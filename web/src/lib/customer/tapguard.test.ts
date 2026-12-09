import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blocked, notePointer, settle } from './tapguard.ts';

beforeEach(() => vi.useFakeTimers({ toFake: ['performance', 'Date'] }));
afterEach(() => vi.useRealTimers());

describe('tap guard', () => {
  it('swallows a second tap on the same spot right after content moved', () => {
    vi.advanceTimersByTime(10_000);
    notePointer(100, 500);
    expect(blocked()).toBe(false); // the first tap itself
    settle(); // e.g. the line under the finger was removed
    vi.advanceTimersByTime(150);
    notePointer(104, 498);
    expect(blocked()).toBe(true);
  });

  it('allows taps elsewhere, later taps and keyboard activation', () => {
    vi.advanceTimersByTime(20_000);
    notePointer(100, 500);
    settle();
    vi.advanceTimersByTime(100);
    notePointer(300, 120); // different place
    expect(blocked()).toBe(false);

    notePointer(100, 500);
    settle();
    vi.advanceTimersByTime(450); // after the settle window
    notePointer(100, 500);
    expect(blocked()).toBe(false);

    vi.advanceTimersByTime(5_000);
    settle(); // no recent pointer: keyboard, nothing to guard
    expect(blocked()).toBe(false);
  });
});
