import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.ts';
import { ChipProvider } from './providers/chip.ts';
import { createProvider } from './providers/index.ts';
import { MockPaymentsForbiddenError, MockProvider } from './providers/mock.ts';
import { NotImplementedError } from './providers/types.ts';

const env = (over: Record<string, string | undefined> = {}) => {
  const base: Record<string, string | undefined> = {
    SUPABASE_URL: 'https://abc.supabase.co/',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-key-value',
    SITE_URL: 'https://order.example.com/',
    PAYMENT_PROVIDER: 'mock',
    ALLOW_MOCK_PAYMENTS: 'true',
    MOCK_WEBHOOK_SECRET: 'm'.repeat(32),
    RATE_LIMIT_SALT: 'r'.repeat(16),
    ...over
  };
  return (k: string) => base[k];
};

describe('loadConfig', () => {
  it('loads and normalises', () => {
    const c = loadConfig(env());
    expect(c.siteUrl).toBe('https://order.example.com');
    expect(c.allowedOrigins).toEqual(['https://order.example.com']);
    expect(c.webhookUrl).toBe('https://abc.supabase.co/functions/v1/payment-webhook');
  });

  it('names missing vars without printing secret values', () => {
    try {
      loadConfig(env({ SUPABASE_SERVICE_ROLE_KEY: undefined, RATE_LIMIT_SALT: '' }));
      throw new Error('expected failure');
    } catch (e) {
      expect(e).toBeInstanceOf(ConfigError);
      expect((e as Error).message).toBe('Missing env: SUPABASE_SERVICE_ROLE_KEY, RATE_LIMIT_SALT');
    }
    try {
      loadConfig(env({ MOCK_WEBHOOK_SECRET: 'short-secret' }));
    } catch (e) {
      expect((e as Error).message).not.toContain('short-secret');
    }
  });

  it('refuses the mock provider without the explicit dev opt-in', () => {
    expect(() => loadConfig(env({ ALLOW_MOCK_PAYMENTS: undefined }))).toThrow(
      /ALLOW_MOCK_PAYMENTS/
    );
    expect(() => loadConfig(env({ PAYMENT_PROVIDER: 'stripe' }))).toThrow(/PAYMENT_PROVIDER/);
  });

  it('defaults APP_ENV to development and rejects unknown values', () => {
    expect(loadConfig(env()).appEnv).toBe('development');
    expect(loadConfig(env({ APP_ENV: 'test' })).appEnv).toBe('test');
    expect(() => loadConfig(env({ APP_ENV: 'prod' }))).toThrow(/APP_ENV must be one of/);
  });

  it('refuses every mock payment path when APP_ENV=production', () => {
    // mock provider selected
    expect(() => loadConfig(env({ APP_ENV: 'production' }))).toThrow(
      /PAYMENT_PROVIDER=mock is not allowed when APP_ENV=production/
    );
    // real provider, but the mock flag left on by mistake (would enable mock-gateway)
    expect(() =>
      loadConfig(
        env({ APP_ENV: 'production', PAYMENT_PROVIDER: 'hitpay', ALLOW_MOCK_PAYMENTS: 'true' })
      )
    ).toThrow(/ALLOW_MOCK_PAYMENTS must not be true/);
    // a correct production config loads
    const ok = loadConfig(
      env({ APP_ENV: 'production', PAYMENT_PROVIDER: 'hitpay', ALLOW_MOCK_PAYMENTS: undefined })
    );
    expect(ok).toMatchObject({ appEnv: 'production', allowMockPayments: false });
  });

  it('createProvider and the MockProvider constructor refuse production on their own', () => {
    const prodLike = { ...loadConfig(env()), appEnv: 'production' as const };
    expect(() => createProvider(prodLike)).toThrow(ConfigError);
    expect(() => createProvider({ ...loadConfig(env()), allowMockPayments: false })).toThrow(
      ConfigError
    );
    expect(
      () => new MockProvider({ secret: 's'.repeat(40), siteUrl: 'x', appEnv: 'production' })
    ).toThrow(MockPaymentsForbiddenError);
    expect(
      new MockProvider({ secret: 's'.repeat(40), siteUrl: 'x', appEnv: 'development' }).name
    ).toBe('mock');
  });

  it('CHIP requires a valid business-owned BUSINESS_EMAIL and sends only that', () => {
    const chipEnv = { PAYMENT_PROVIDER: 'chip', ALLOW_MOCK_PAYMENTS: undefined };
    expect(() => loadConfig(env(chipEnv))).toThrow(/requires BUSINESS_EMAIL/);
    expect(() => loadConfig(env({ ...chipEnv, BUSINESS_EMAIL: 'not-an-email' }))).toThrow(
      /BUSINESS_EMAIL must be a valid email/
    );
    const c = loadConfig(env({ ...chipEnv, BUSINESS_EMAIL: ' orders@kopi.example ' }));
    expect(c.businessEmail).toBe('orders@kopi.example');
    const p = createProvider(c) as ChipProvider;
    expect(p.purchaseClient()).toEqual({ email: 'orders@kopi.example' });
    expect(() => new ChipProvider({ businessEmail: '' })).toThrow(/BUSINESS_EMAIL/);
    // optional for other providers
    expect(loadConfig(env()).businessEmail).toBeUndefined();
  });

  it('chip/hitpay providers are stubs that refuse to work', async () => {
    for (const name of ['chip', 'hitpay']) {
      const provider = createProvider(
        loadConfig(
          env({
            PAYMENT_PROVIDER: name,
            ALLOW_MOCK_PAYMENTS: undefined,
            BUSINESS_EMAIL: 'orders@kopi.example'
          })
        )
      );
      await expect(provider.verifyWebhook('{}', new Headers())).rejects.toBeInstanceOf(
        NotImplementedError
      );
      expect(() => provider.parseEvent('{}', new Headers())).toThrow(NotImplementedError);
    }
  });
});

describe('TURNSTILE_SECRET (RT-02)', () => {
  it('is optional: unset means the check is off', () => {
    expect(loadConfig(env()).turnstileSecret).toBeUndefined();
    expect(loadConfig(env({ TURNSTILE_SECRET: '  ' })).turnstileSecret).toBeUndefined();
  });

  it('is loaded when set, and the .env.example placeholder is refused', () => {
    expect(loadConfig(env({ TURNSTILE_SECRET: '0x4AAAAAAA-secret-value' })).turnstileSecret).toBe(
      '0x4AAAAAAA-secret-value'
    );
    expect(() => loadConfig(env({ TURNSTILE_SECRET: 'replace-with-turnstile-secret' }))).toThrow(
      /TURNSTILE_SECRET/
    );
  });
});
