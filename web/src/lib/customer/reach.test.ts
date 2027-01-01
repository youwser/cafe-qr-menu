import { afterEach, describe, expect, it, vi } from 'vitest';
import { canLeaveFor } from './reach.ts';

const HERE = 'https://shop.test/cart';
const stub = (onLine: boolean, fetch: typeof globalThis.fetch) => {
  vi.stubGlobal('navigator', { onLine });
  vi.stubGlobal('fetch', fetch);
};
afterEach(() => vi.unstubAllGlobals());

describe('canLeaveFor', () => {
  it('is false while the browser says offline, without a request', async () => {
    const f = vi.fn();
    stub(false, f);
    expect(await canLeaveFor('https://gate.test/p/1', HERE)).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });

  it('probes a page on our own origin and needs some answer', async () => {
    const ok = vi.fn().mockResolvedValue(new Response(null, { status: 405 }));
    stub(true, ok);
    expect(await canLeaveFor('/pay/mock/x', HERE)).toBe(true);
    expect(ok.mock.calls[0]![1]).toMatchObject({ method: 'HEAD', cache: 'no-store' });
    stub(true, vi.fn().mockRejectedValue(new TypeError('offline')));
    expect(await canLeaveFor('/pay/mock/x', HERE)).toBe(false);
  });

  it('never calls another origin (the gateway): online is enough', async () => {
    const f = vi.fn();
    stub(true, f);
    expect(await canLeaveFor('https://gate.test/p/1', HERE)).toBe(true);
    expect(f).not.toHaveBeenCalled();
  });
});
