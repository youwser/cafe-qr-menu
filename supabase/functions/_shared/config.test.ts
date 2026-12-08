import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './config.ts';
import { createProvider } from './providers/index.ts';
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

  it('chip/hitpay providers are stubs that refuse to work', async () => {
    for (const name of ['chip', 'hitpay']) {
      const provider = createProvider(
        loadConfig(env({ PAYMENT_PROVIDER: name, ALLOW_MOCK_PAYMENTS: undefined }))
      );
      await expect(provider.verifyWebhook('{}', new Headers())).rejects.toBeInstanceOf(
        NotImplementedError
      );
      expect(() => provider.parseEvent('{}', new Headers())).toThrow(NotImplementedError);
    }
  });
});
