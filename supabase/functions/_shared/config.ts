/**
 * Edge Function configuration from environment variables.
 * Secrets (service role key, gateway keys, webhook secrets) exist ONLY here, in
 * Supabase Edge Function secrets — never in web/ and never committed.
 * Error messages name missing variables but never print their values.
 */
import type { ProviderName } from './providers/types.ts';

export type HitPayEnvName = 'sandbox' | 'live';

/** Deployment environment marker (APP_ENV). Mock payments are refused in production. */
export const APP_ENVS = ['development', 'test', 'staging', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

/**
 * The placeholder values in supabase/functions/.env.example are public (committed), so
 * a deployment that still uses them has no secret at all (security review SEC-05).
 */
function isPlaceholder(value: string): boolean {
  return /replace-with|changeme|placeholder|xxxxxxxx/i.test(value);
}

/** Deliberately simple: one @, no spaces, a dot in the domain. */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface FunctionConfig {
  /** APP_ENV (default 'development'). 'production' forbids every mock payment path. */
  appEnv: AppEnv;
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
  /**
   * BUSINESS_EMAIL: a business-owned address sent to gateways that insist on a payer
   * email (CHIP). Customers are never asked for an email (see CLAUDE.md section 7).
   */
  businessEmail: string | undefined;
  /**
   * TURNSTILE_SECRET (RT-02): when set, create-order requires a valid Cloudflare
   * Turnstile token. Unset = the check is off.
   */
  turnstileSecret: string | undefined;
  /** Lets the hourly GitHub check run the payment sweep without the owner's sign-in. */
  reconcileKey?: string | undefined;
  /** HitPay (PAYMENT_PROVIDER=hitpay only; undefined otherwise). See docs/hitpay-setup.md. */
  hitpayApiKey?: string | undefined;
  /** Per-webhook salt (Developers > Webhook Endpoints), NOT the API-key salt. */
  hitpayWebhookSalt?: string | undefined;
  hitpayEnv?: HitPayEnvName | undefined;
  /** HITPAY_ALLOW_SANDBOX_IN_PRODUCTION=true: explicit opt-in to sandbox with APP_ENV=production. */
  hitpayAllowSandboxInProduction?: boolean;
  /** HITPAY_SANDBOX_METHODS: sandbox-only payment_methods[] override (e.g. card). */
  hitpaySandboxMethods?: string[] | undefined;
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

  const appEnvRaw = get('APP_ENV')?.trim() || 'development';
  if (!(APP_ENVS as readonly string[]).includes(appEnvRaw)) {
    throw new ConfigError(`APP_ENV must be one of ${APP_ENVS.join(' | ')}`);
  }
  const appEnv = appEnvRaw as AppEnv;

  if (!['mock', 'chip', 'hitpay'].includes(provider)) {
    throw new ConfigError('PAYMENT_PROVIDER must be one of mock | chip | hitpay');
  }
  if (rateLimitSalt.length < 16) throw new ConfigError('RATE_LIMIT_SALT must be >= 16 chars');
  if (isPlaceholder(rateLimitSalt)) {
    throw new ConfigError(
      'RATE_LIMIT_SALT is the .env.example placeholder: generate a random value'
    );
  }

  const allowMockPayments = get('ALLOW_MOCK_PAYMENTS') === 'true';
  const mockWebhookSecret = get('MOCK_WEBHOOK_SECRET')?.trim() || undefined;
  if (appEnv === 'production') {
    // Fail closed: a production deployment must never be able to load the mock provider
    // or the mock-gateway function, even if ALLOW_MOCK_PAYMENTS is set by mistake.
    if (provider === 'mock') {
      throw new ConfigError('PAYMENT_PROVIDER=mock is not allowed when APP_ENV=production');
    }
    if (allowMockPayments) {
      throw new ConfigError('ALLOW_MOCK_PAYMENTS must not be true when APP_ENV=production');
    }
  }
  if (provider === 'mock') {
    if (!allowMockPayments) {
      throw new ConfigError('PAYMENT_PROVIDER=mock requires ALLOW_MOCK_PAYMENTS=true (dev only)');
    }
    if (!mockWebhookSecret || mockWebhookSecret.length < 32) {
      throw new ConfigError('MOCK_WEBHOOK_SECRET must be set (>= 32 chars) for the mock provider');
    }
    if (isPlaceholder(mockWebhookSecret)) {
      throw new ConfigError(
        'MOCK_WEBHOOK_SECRET is the .env.example placeholder: generate a random value'
      );
    }
  }

  const businessEmail = get('BUSINESS_EMAIL')?.trim() || undefined;
  if (businessEmail !== undefined && !EMAIL_PATTERN.test(businessEmail)) {
    throw new ConfigError('BUSINESS_EMAIL must be a valid email address');
  }
  if (provider === 'chip' && !businessEmail) {
    throw new ConfigError(
      'PAYMENT_PROVIDER=chip requires BUSINESS_EMAIL (a business-owned address; never a customer email)'
    );
  }

  const turnstileSecret = get('TURNSTILE_SECRET')?.trim() || undefined;
  if (turnstileSecret !== undefined && isPlaceholder(turnstileSecret)) {
    throw new ConfigError('TURNSTILE_SECRET is the .env.example placeholder: use the real secret');
  }
  // Cloudflare's published dummy secrets (1x000…AA always passes) switch the check off.
  if (
    appEnv === 'production' &&
    turnstileSecret &&
    /^[123]x0{20,}[A-Z]{2}$/.test(turnstileSecret)
  ) {
    throw new ConfigError('TURNSTILE_SECRET is a Cloudflare test secret: use the real secret');
  }

  // The hourly missed-payment check from GitHub (reconcile-payments). Unset = owner only.
  const reconcileKey = get('RECONCILE_KEY')?.trim() || undefined;
  if (reconcileKey !== undefined) {
    if (isPlaceholder(reconcileKey)) {
      throw new ConfigError(
        'RECONCILE_KEY is the .env.example placeholder: generate a random value'
      );
    }
    if (reconcileKey.length < 32) throw new ConfigError('RECONCILE_KEY must be >= 32 chars');
  }

  let hitpay: Pick<
    FunctionConfig,
    | 'hitpayApiKey'
    | 'hitpayWebhookSalt'
    | 'hitpayEnv'
    | 'hitpayAllowSandboxInProduction'
    | 'hitpaySandboxMethods'
  > = {};
  if (provider === 'hitpay') {
    const apiKey = get('HITPAY_API_KEY')?.trim() ?? '';
    const salt = get('HITPAY_WEBHOOK_SALT')?.trim() ?? '';
    const hpEnv = get('HITPAY_ENV')?.trim() ?? '';
    const absent = [
      ['HITPAY_API_KEY', apiKey],
      ['HITPAY_WEBHOOK_SALT', salt],
      ['HITPAY_ENV', hpEnv]
    ]
      .filter(([, v]) => !v)
      .map(([k]) => k);
    if (absent.length) {
      throw new ConfigError(`PAYMENT_PROVIDER=hitpay requires ${absent.join(', ')}`);
    }
    if (hpEnv !== 'sandbox' && hpEnv !== 'live') {
      throw new ConfigError('HITPAY_ENV must be sandbox | live');
    }
    if (isPlaceholder(apiKey)) {
      throw new ConfigError('HITPAY_API_KEY is the .env.example placeholder: use the real key');
    }
    if (isPlaceholder(salt)) {
      throw new ConfigError(
        'HITPAY_WEBHOOK_SALT is the .env.example placeholder: use the webhook endpoint salt'
      );
    }
    const allowSandboxInProduction = get('HITPAY_ALLOW_SANDBOX_IN_PRODUCTION') === 'true';
    if (appEnv === 'production' && hpEnv === 'sandbox' && !allowSandboxInProduction) {
      throw new ConfigError(
        'HITPAY_ENV=sandbox is not allowed when APP_ENV=production (set HITPAY_ALLOW_SANDBOX_IN_PRODUCTION=true to override)'
      );
    }
    const methodsRaw = get('HITPAY_SANDBOX_METHODS')?.trim() ?? '';
    let sandboxMethods: string[] | undefined;
    if (methodsRaw) {
      if (hpEnv !== 'sandbox') {
        throw new ConfigError('HITPAY_SANDBOX_METHODS is only allowed with HITPAY_ENV=sandbox');
      }
      sandboxMethods = methodsRaw.split(',').map((m) => m.trim());
      if (!sandboxMethods.every((m) => /^[a-z][a-z0-9_]{0,39}$/.test(m))) {
        throw new ConfigError('HITPAY_SANDBOX_METHODS must be comma-separated HitPay method codes');
      }
    }
    hitpay = {
      hitpayApiKey: apiKey,
      hitpayWebhookSalt: salt,
      hitpayEnv: hpEnv,
      hitpayAllowSandboxInProduction: allowSandboxInProduction,
      hitpaySandboxMethods: sandboxMethods
    };
  }

  const allowedOrigins = (get('ALLOWED_ORIGINS') ?? siteUrl)
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  return {
    appEnv,
    supabaseUrl,
    serviceRoleKey,
    siteUrl,
    allowedOrigins,
    paymentProvider: provider as ProviderName,
    allowMockPayments,
    mockWebhookSecret,
    rateLimitSalt,
    webhookUrl: get('PAYMENT_WEBHOOK_URL')?.trim() || `${supabaseUrl}/functions/v1/payment-webhook`,
    businessEmail,
    turnstileSecret,
    reconcileKey,
    ...hitpay
  };
}

/**
 * create-order only: a real shop never takes online orders with the robot check off, so a
 * forgotten TURNSTILE_SECRET answers "misconfigured" (the uptime check then alarms) instead
 * of going unnoticed. The payment functions must keep working, so loadConfig allows it.
 */
export function requireRobotCheck(config: Pick<FunctionConfig, 'appEnv' | 'turnstileSecret'>) {
  if (config.appEnv === 'production' && !config.turnstileSecret) {
    throw new ConfigError('TURNSTILE_SECRET is required for create-order when APP_ENV=production');
  }
}
