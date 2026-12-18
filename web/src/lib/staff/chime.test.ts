import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHIME_GAP_MS, chime, resetChimeForTests, unlockAudio } from './chime.ts';

/** Counts oscillators started: every chime is two notes. */
let started = 0;
class FakeAudio {
  state = 'suspended';
  currentTime = 0;
  destination = {};
  resume() {
    this.state = 'running';
    return Promise.resolve();
  }
  createGain() {
    return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} };
  }
  createOscillator() {
    return {
      type: '',
      frequency: { value: 0 },
      connect: (g: unknown) => g,
      start: () => started++,
      stop() {}
    };
  }
}

describe('new-order chime', () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    started = 0;
    (globalThis as unknown as { AudioContext: unknown }).AudioContext = FakeAudio;
    resetChimeForTests();
    expect(await unlockAudio()).toBe(true);
  });
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as unknown as { AudioContext?: unknown }).AudioContext;
  });

  it('plays one chime (two notes) for a single order', () => {
    expect(chime()).toBe(true);
    expect(started).toBe(2);
  });

  it('plays once for a burst of orders, not once per order', () => {
    for (let i = 0; i < 6; i++) {
      chime();
      vi.advanceTimersByTime(350); // six orders inside two seconds
    }
    expect(started).toBe(2);
  });

  it('chimes again once the gap has passed', () => {
    chime();
    vi.advanceTimersByTime(CHIME_GAP_MS + 1);
    chime();
    expect(started).toBe(4);
  });

  it('the sound check at the start of a shift does not use up the gap', () => {
    chime({ check: true });
    expect(started).toBe(2);
    vi.advanceTimersByTime(500);
    chime(); // the first real order, half a second later, still sounds
    expect(started).toBe(4);
  });

  it('a muted burst still reports sound as ready', () => {
    chime();
    expect(chime()).toBe(true);
  });
});
