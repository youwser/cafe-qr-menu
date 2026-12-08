/**
 * Edge Function configuration from environment variables.
 * Secrets (service role key, gateway keys, webhook secrets) exist ONLY here, in
 * Supabase Edge Function secrets — never in web/ and never committed.
 * Error messages name missing variables but never print their values.
 */
import type { ProviderName } from './providers/types.ts';

export interface FunctionConfig {
  supabaseUrl: string;
  serviceRoleKey: string;
  /** Public site origin, e.g. https://order.example.com (no trailing slash). */
  siteUrl: string;
  allowedOrigins: string[];
  paymentProvider: ProviderName;
  /** Explicit opt-in required for the mock provider / mock-gateway function. */
  allowMockPayments: boolean;
  mockWebhookSecret: string | undefined;
  rateLimitSalt: string;
  webhookUrl: string;
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export function loadConfig(get: (key: string) => string | undefined): FunctionConfig {
  const missing: string[] = [];
  const req = (k: string): string => {
    const v = get(k)?.trim();
    if (!v) missing.push(k);
    return v ?? '';
  };

  const supabaseUrl = req('SUPABASE_URL').replace(/\/+$/, '');
  const serviceRoleKey = req('SUPABASE_SERVICE_ROLE_KEY');
  const siteUrl = req('SITE_URL').replace(/\/+$/, '');
  const provider = req('PAYMENT_PROVIDER');
  const rateLimitSalt = req('RATE_LIMIT_SALT');
  if (missing.length) throw new ConfigError(`Missing env: ${missing.join(', ')}`);

  if (!['mock', 'chip', 'hitpay'].includes(provider)) {
    throw new ConfigError('PAYMENT_PROVIDER must be one of mock | chip | hitpay');
  }
  if (rateLimitSalt.length < 16) throw new ConfigError('RATE_LIMIT_SALT must be >= 16 chars');

  const allowMockPayments = get('ALLOW_MOCK_PAYMENTS') === 'true';
  const mockWebhookSecret = get('MOCK_WEBHOOK_SECRET')?.trim() || undefined;
  if (provider === 'mock') {
    if (!allowMockPayments) {
      throw new ConfigError('PAYMENT_PROVIDER=mock requires ALLOW_MOCK_PAYMENTS=true (dev only)');
    }
    if (!mockWebhookSecret || mockWebhookSecret.length < 32) {
      throw new ConfigError('MOCK_WEBHOOK_SECRET must be set (>= 32 chars) for the mock provider');
    }
  }

  const allowedOrigins = (get('ALLOWED_ORIGINS') ?? siteUrl)
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return {
    supabaseUrl,
    serviceRoleKey,
    siteUrl,
    allowedOrigins,
    paymentProvider: provider as ProviderName,
    allowMockPayments,
    mockWebhookSecret,
    rateLimitSalt,
    webhookUrl: get('PAYMENT_WEBHOOK_URL')?.trim() || `${supabaseUrl}/functions/v1/payment-webhook`
  };
}
