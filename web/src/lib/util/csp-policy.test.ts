import { describe, expect, it } from 'vitest';
import { buildPolicy } from '../../../scripts/csp-policy.mjs';

const directives = (p: string) =>
  new Map(
    p.split(';').map((d) => {
      const [name, ...values] = d.trim().split(/\s+/);
      return [name!, values] as const;
    })
  );

const base = { hashes: ["'sha256-abc='"], supabaseUrl: 'https://abc.supabase.co' };

describe('CSP builder', () => {
  it('without a Turnstile key: nothing from Cloudflare is allowed', () => {
    const d = directives(buildPolicy(base));
    expect(d.get('script-src')).toEqual(["'self'", "'sha256-abc='"]);
    expect(d.get('frame-src')).toBeUndefined(); // default-src 'self'
    expect(buildPolicy(base)).not.toContain('challenges.cloudflare.com');
    expect(d.get('connect-src')).toEqual([
      "'self'",
      'https://abc.supabase.co',
      'wss://abc.supabase.co'
    ]);
  });

  it('RT-02: with a Turnstile site key, only challenges.cloudflare.com is added (script + frame)', () => {
    const d = directives(buildPolicy({ ...base, turnstileSiteKey: '0x4AAAAAAAkey' }));
    expect(d.get('script-src')).toEqual([
      "'self'",
      "'sha256-abc='",
      'https://challenges.cloudflare.com'
    ]);
    expect(d.get('frame-src')).toEqual(["'self'", 'https://challenges.cloudflare.com']);
    expect(d.get('connect-src')).not.toContain('https://challenges.cloudflare.com');
    expect(d.get('default-src')).toEqual(["'self'"]);
  });

  it('demo build: talks to nobody, even if a Turnstile key is in the environment', () => {
    const p = buildPolicy({ ...base, demo: true, turnstileSiteKey: 'key' });
    expect(directives(p).get('connect-src')).toEqual(["'self'"]);
    expect(p).not.toContain('challenges.cloudflare.com');
  });
});
