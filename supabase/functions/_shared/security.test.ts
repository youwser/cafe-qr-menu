/**
 * Red-team PoCs for the Edge Function helpers (docs/security-review.md).
 */
import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.ts';
import { BodyTooLargeError, clientIp, readTextLimited } from './http.ts';

describe('SEC-02 rate-limit key cannot be chosen by the client', () => {
  const req = (h: Record<string, string>) => new Request('https://fn.test', { headers: h });

  it('uses cf-connecting-ip (overwritten by Cloudflare) over anything the client sends', () => {
    expect(
      clientIp(
        req({
          'cf-connecting-ip': '198.51.100.1',
          'x-real-ip': '1.1.1.1',
          'x-forwarded-for': '2.2.2.2, 198.51.100.1'
        })
      )
    ).toBe('198.51.100.1');
  });

  it('ignores a client-supplied x-real-ip and the client-controlled left of x-forwarded-for', () => {
    // PoC: before the fix each request below landed in its own rate-limit bucket, so
    // rotating a header defeated the 30 orders / 10 min limit.
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) {
      seen.add(
        clientIp(
          req({ 'x-real-ip': `10.0.0.${i}`, 'x-forwarded-for': `203.0.113.${i}, 192.0.2.7` })
        )
      );
    }
    expect([...seen]).toEqual(['192.0.2.7']); // the hop appended by the platform proxy
  });

  it('S3-05: one IPv6 /64 (a single home line or phone) is one bucket', () => {
    const ip = (v: string) => clientIp(req({ 'cf-connecting-ip': v }));
    const seen = new Set<string>();
    for (let i = 1; i <= 50; i++) seen.add(ip(`2001:db8:1:2:${i.toString(16)}::${i}`));
    seen.add(ip('2001:0DB8:0001:0002::1'));
    expect([...seen]).toEqual(['2001:db8:1:2::/64']);
    expect(ip('2001:db8:1:3::1')).toBe('2001:db8:1:3::/64');
    expect(ip('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ip('::1')).toBe('0:0:0:0::/64');
    expect(ip('::ffff:198.51.100.1')).toBe('198.51.100.1');
  });

  it('falls back to "unknown" (one shared bucket) when there is no proxy header', () => {
    expect(clientIp(req({ 'x-real-ip': '9.9.9.9' }))).toBe('unknown');
  });
});

describe('SEC-05 placeholder secrets from .env.example are refused', () => {
  const env = (over: Record<string, string | undefined> = {}) => {
    const base: Record<string, string | undefined> = {
      SUPABASE_URL: 'https://abc.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-value',
      SITE_URL: 'https://order.example.com',
      PAYMENT_PROVIDER: 'mock',
      ALLOW_MOCK_PAYMENTS: 'true',
      MOCK_WEBHOOK_SECRET: '9f4c1a7e2b6d8e0f3a5c7b9d1e2f4a6c',
      RATE_LIMIT_SALT: '5e8a1c3f7b9d2e4a',
      ...over
    };
    return (k: string) => base[k];
  };

  it('the committed example values cannot be deployed', () => {
    // values copied verbatim from supabase/functions/.env.example (public in the repo):
    // anyone could forge mock webhooks / recompute IP hashes with them.
    expect(() =>
      loadConfig(env({ MOCK_WEBHOOK_SECRET: 'replace-with-openssl-rand-hex-32-output-xxxxxxxx' }))
    ).toThrow(ConfigError);
    expect(() => loadConfig(env({ RATE_LIMIT_SALT: 'replace-with-openssl-rand-hex-16' }))).toThrow(
      /RATE_LIMIT_SALT/
    );
    expect(() => loadConfig(env())).not.toThrow();
  });
});

describe('SEC-06 request bodies are capped while streaming', () => {
  it('stops reading a chunked body without content-length once it passes the cap', async () => {
    let pulled = 0;
    const chunk = new Uint8Array(1024).fill(120);
    const body = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled += chunk.byteLength;
        if (pulled > 10 * 1024 * 1024) c.close();
        else c.enqueue(chunk);
      }
    });
    const req = new Request('https://fn.test', {
      method: 'POST',
      body,
      duplex: 'half'
    } as RequestInit);
    expect(req.headers.get('content-length')).toBeNull();
    await expect(readTextLimited(req, 16 * 1024)).rejects.toBeInstanceOf(BodyTooLargeError);
    // PoC: before the fix the whole 10 MB stream was buffered before the size check.
    expect(pulled).toBeLessThan(64 * 1024);
  });

  it('still reads normal bodies, including multi-byte text', async () => {
    const text = JSON.stringify({ pickup_name: 'Mei Ling 美玲', note: 'kurang manis' });
    const req = new Request('https://fn.test', { method: 'POST', body: text });
    expect(await readTextLimited(req, 1024)).toBe(text);
  });
});
