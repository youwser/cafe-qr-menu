import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig, requireRobotCheck } from './config.ts';
import { ChipProvider } from './providers/chip.ts';
import { HitPayProvider } from './providers/hitpay.ts';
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

const HITPAY_LIVE = {
  PAYMENT_PROVIDER: 'hitpay',
  HITPAY_API_KEY: 'fake-hitpay-api-key-for-tests',
  HITPAY_WEBHOOK_SALT: 'fake-hitpay-webhook-salt-for-tests',
  HITPAY_ENV: 'live'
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
      loadConfig(env({ APP_ENV: 'production', ...HITPAY_LIVE, ALLOW_MOCK_PAYMENTS: 'true' }))
    ).toThrow(/ALLOW_MOCK_PAYMENTS must not be true/);
    // a correct production config loads
    const ok = loadConfig(
      env({ APP_ENV: 'production', ...HITPAY_LIVE, ALLOW_MOCK_PAYMENTS: undefined })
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

  it('chip is still a stub that refuses to work', async () => {
    const provider = createProvider(
      loadConfig(
        env({
          PAYMENT_PROVIDER: 'chip',
          ALLOW_MOCK_PAYMENTS: undefined,
          BUSINESS_EMAIL: 'orders@kopi.example'
        })
      )
    );
    await expect(provider.verifyWebhook('{}', new Headers())).rejects.toBeInstanceOf(
      NotImplementedError
    );
    expect(() => provider.parseEvent('{}', new Headers())).toThrow(NotImplementedError);
  });
});

describe('HitPay config (PAYMENT_PROVIDER=hitpay)', () => {
  const hp = (over: Record<string, string | undefined> = {}) =>
    env({ ALLOW_MOCK_PAYMENTS: undefined, ...HITPAY_LIVE, ...over });

  it('loads the HitPay settings and builds a HitPayProvider', () => {
    const c = loadConfig(hp({ HITPAY_ENV: ' sandbox ' }));
    expect(c).toMatchObject({
      paymentProvider: 'hitpay',
      hitpayApiKey: 'fake-hitpay-api-key-for-tests',
      hitpayWebhookSalt: 'fake-hitpay-webhook-salt-for-tests',
      hitpayEnv: 'sandbox',
      hitpayAllowSandboxInProduction: false,
      hitpaySandboxMethods: undefined
    });
    const p = createProvider(c);
    expect(p).toBeInstanceOf(HitPayProvider);
    expect(p.name).toBe('hitpay');
  });

  it('requires the API key, the per-webhook salt and an explicit HITPAY_ENV (names only)', () => {
    try {
      loadConfig(hp({ HITPAY_API_KEY: undefined, HITPAY_WEBHOOK_SALT: ' ', HITPAY_ENV: '' }));
      throw new Error('expected failure');
    } catch (e) {
      expect((e as Error).message).toBe(
        'PAYMENT_PROVIDER=hitpay requires HITPAY_API_KEY, HITPAY_WEBHOOK_SALT, HITPAY_ENV'
      );
    }
    expect(() => loadConfig(hp({ HITPAY_ENV: 'production' }))).toThrow(
      /HITPAY_ENV must be sandbox \| live/
    );
  });

  it('refuses the .env.example placeholders without printing them', () => {
    for (const k of ['HITPAY_API_KEY', 'HITPAY_WEBHOOK_SALT']) {
      const value = 'replace-with-hitpay-value';
      try {
        loadConfig(hp({ [k]: value }));
        throw new Error('expected failure');
      } catch (e) {
        expect((e as Error).message).toContain(k);
        expect((e as Error).message).not.toContain(value);
      }
    }
  });

  it('production refuses sandbox unless HITPAY_ALLOW_SANDBOX_IN_PRODUCTION=true', () => {
    expect(() => loadConfig(hp({ APP_ENV: 'production', HITPAY_ENV: 'sandbox' }))).toThrow(
      /HITPAY_ENV=sandbox is not allowed when APP_ENV=production/
    );
    const c = loadConfig(
      hp({
        APP_ENV: 'production',
        HITPAY_ENV: 'sandbox',
        HITPAY_ALLOW_SANDBOX_IN_PRODUCTION: 'true'
      })
    );
    expect(c.hitpayAllowSandboxInProduction).toBe(true);
    expect(createProvider(c).name).toBe('hitpay');
    // and createProvider refuses on its own (defence in depth)
    expect(() => createProvider({ ...c, hitpayAllowSandboxInProduction: false })).toThrow(
      /sandbox/
    );
  });

  it('HITPAY_SANDBOX_METHODS: sandbox only, simple method codes', () => {
    const c = loadConfig(
      hp({ HITPAY_ENV: 'sandbox', HITPAY_SANDBOX_METHODS: 'card, paynow_online' })
    );
    expect(c.hitpaySandboxMethods).toEqual(['card', 'paynow_online']);
    expect(() => loadConfig(hp({ HITPAY_SANDBOX_METHODS: 'card' }))).toThrow(
      /HITPAY_SANDBOX_METHODS is only allowed with HITPAY_ENV=sandbox/
    );
    expect(() =>
      loadConfig(hp({ HITPAY_ENV: 'sandbox', HITPAY_SANDBOX_METHODS: 'card;drop' }))
    ).toThrow(/HITPAY_SANDBOX_METHODS/);
  });

  it('other providers ignore the HitPay settings', () => {
    expect(loadConfig(env()).hitpayApiKey).toBeUndefined();
  });
});

describe('RECONCILE_KEY', () => {
  it('is optional, and refuses placeholders and short keys', () => {
    expect(loadConfig(env()).reconcileKey).toBeUndefined();
    expect(loadConfig(env({ RECONCILE_KEY: 'a'.repeat(64) })).reconcileKey).toBe('a'.repeat(64));
    for (const bad of ['short', 'replace-with-openssl-rand-hex-32-xxxxxxxx']) {
      expect(() => loadConfig(env({ RECONCILE_KEY: bad })), bad).toThrow(/RECONCILE_KEY/);
    }
  });
});

describe('TURNSTILE_SECRET (RT-02)', () => {
  it('create-order refuses to run in production without it', () => {
    const none = { turnstileSecret: undefined };
    expect(() => requireRobotCheck({ appEnv: 'production', ...none })).toThrow(/TURNSTILE_SECRET/);
    expect(() => requireRobotCheck({ appEnv: 'staging', ...none })).not.toThrow();
    expect(() =>
      requireRobotCheck({ appEnv: 'production', turnstileSecret: '0x4-real' })
    ).not.toThrow();
  });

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

  it("S3-06: Cloudflare's published always-pass test secret is refused in production", () => {
    const testSecret = `1x${'0'.repeat(31)}AA`;
    const prod = {
      APP_ENV: 'production',
      PAYMENT_PROVIDER: 'chip',
      BUSINESS_EMAIL: 'truck@example.com',
      ALLOW_MOCK_PAYMENTS: undefined
    };
    expect(() => loadConfig(env({ ...prod, TURNSTILE_SECRET: testSecret }))).toThrow(
      /TURNSTILE_SECRET/
    );
    expect(loadConfig(env({ TURNSTILE_SECRET: testSecret })).turnstileSecret).toBe(testSecret);
  });
});
