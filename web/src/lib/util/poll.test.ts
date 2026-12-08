import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { poll } from './poll';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('poll', () => {
  it('runs immediately then every interval until done', async () => {
    let n = 0;
    const task = vi.fn(async () => ({ done: ++n >= 3 }));
    poll(task, 5000);
    await vi.advanceTimersByTimeAsync(0);
    expect(task).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(task).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(task).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(20000);
    expect(task).toHaveBeenCalledTimes(3);
  });

  it('keeps polling after errors and stops on stop()', async () => {
    const onError = vi.fn();
    const task = vi.fn(async () => {
      throw new Error('offline');
    });
    const stop = poll(task, 1000, onError);
    await vi.advanceTimersByTimeAsync(2500);
    expect(task).toHaveBeenCalledTimes(3);
    expect(onError).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(5000);
    expect(task).toHaveBeenCalledTimes(3);
  });
});
