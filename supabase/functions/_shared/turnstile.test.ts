import { describe, expect, it } from 'vitest';
import { TURNSTILE_VERIFY_URL, verifyTurnstile, type FetchLike } from './turnstile.ts';

const SECRET = 'turnstile-secret-for-tests-only';

/** A fake siteverify endpoint that records what it was sent. */
function fakeSiteverify(reply: unknown, status = 200) {
  const seen: { url: string; body: URLSearchParams }[] = [];
  const fetchFn: FetchLike = (url, init) => {
    seen.push({ url: String(url), body: new URLSearchParams(String(init?.body ?? '')) });
    return Promise.resolve(
      new Response(JSON.stringify(reply), {
        status,
        headers: { 'content-type': 'application/json' }
      })
    );
  };
  return { fetchFn, seen };
}

describe('verifyTurnstile (RT-02)', () => {
  it('posts secret + token to Cloudflare siteverify and accepts success', async () => {
    const f = fakeSiteverify({ success: true, action: 'checkout' });
    expect(await verifyTurnstile('tok-123', SECRET, f.fetchFn)).toBe('ok');
    expect(f.seen).toHaveLength(1);
    expect(f.seen[0]!.url).toBe(TURNSTILE_VERIFY_URL);
    expect(f.seen[0]!.url).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    expect(f.seen[0]!.body.get('secret')).toBe(SECRET);
    expect(f.seen[0]!.body.get('response')).toBe('tok-123');
    // no client IP is shared with the verifier
    expect(f.seen[0]!.body.has('remoteip')).toBe(false);
  });

  it('missing, empty or oversized tokens are invalid without asking Cloudflare', async () => {
    const f = fakeSiteverify({ success: true });
    for (const t of [null, undefined, '', 'x'.repeat(2049)]) {
      expect(await verifyTurnstile(t, SECRET, f.fetchFn)).toBe('invalid');
    }
    expect(f.seen).toHaveLength(0);
  });

  it('a rejected, reused or wrong-action token is invalid', async () => {
    expect(
      await verifyTurnstile(
        't',
        SECRET,
        fakeSiteverify({ success: false, 'error-codes': ['timeout-or-duplicate'] }).fetchFn
      )
    ).toBe('invalid');
    expect(
      await verifyTurnstile('t', SECRET, fakeSiteverify({ success: true, action: 'login' }).fetchFn)
    ).toBe('invalid');
    expect(await verifyTurnstile('t', SECRET, fakeSiteverify({ success: 'yes' }).fetchFn)).toBe(
      'invalid'
    );
  });

  it('S3-06: our bad secret or a Cloudflare error is "unavailable", not "you are a robot"', async () => {
    for (const code of ['invalid-input-secret', 'missing-input-secret', 'internal-error']) {
      const f = fakeSiteverify({ success: false, 'error-codes': [code] });
      expect(await verifyTurnstile('t', SECRET, f.fetchFn)).toBe('unavailable');
    }
  });

  it('Cloudflare unreachable, 5xx, junk or slow = unavailable (fail closed)', async () => {
    const down: FetchLike = () => Promise.reject(new Error('dns'));
    expect(await verifyTurnstile('t', SECRET, down)).toBe('unavailable');
    expect(await verifyTurnstile('t', SECRET, fakeSiteverify({}, 502).fetchFn)).toBe('unavailable');
    const junk: FetchLike = () => Promise.resolve(new Response('<html>', { status: 200 }));
    expect(await verifyTurnstile('t', SECRET, junk)).toBe('unavailable');
    const slow: FetchLike = (_u, init) =>
      new Promise((_r, reject) =>
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      );
    expect(await verifyTurnstile('t', SECRET, slow, { timeoutMs: 20 })).toBe('unavailable');
  });
});
