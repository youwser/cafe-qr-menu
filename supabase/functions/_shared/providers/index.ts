import { ConfigError, type FunctionConfig } from '../config.ts';
import { ChipProvider } from './chip.ts';
import { HitPayProvider } from './hitpay.ts';
import { MockProvider } from './mock.ts';
import type { PaymentProvider } from './types.ts';

export * from './types.ts';
export {
  MockProvider,
  MockPaymentsForbiddenError,
  signMockPayload,
  MOCK_SIGNATURE_HEADER,
  MOCK_REF_PATTERN
} from './mock.ts';
export { chipPurchaseClient } from './chip.ts';
export { HitPayProvider, HITPAY_SIGNATURE_HEADER } from './hitpay.ts';

export function createProvider(config: FunctionConfig): PaymentProvider {
  switch (config.paymentProvider) {
    case 'mock':
      // loadConfig already refuses this combination; checked again here (defence in depth).
      if (config.appEnv === 'production' || !config.allowMockPayments) {
        throw new ConfigError('mock payments are disabled in this environment');
      }
      return new MockProvider({
        secret: config.mockWebhookSecret ?? '',
        siteUrl: config.siteUrl,
        appEnv: config.appEnv
      });
    case 'chip':
      return new ChipProvider({ businessEmail: config.businessEmail ?? '' });
    case 'hitpay':
      // loadConfig validated these; the constructor checks again (defence in depth).
      return new HitPayProvider({
        apiKey: config.hitpayApiKey ?? '',
        webhookSalt: config.hitpayWebhookSalt ?? '',
        env: config.hitpayEnv ?? ('' as never),
        appEnv: config.appEnv,
        allowSandboxInProduction: config.hitpayAllowSandboxInProduction === true,
        ...(config.hitpaySandboxMethods ? { sandboxMethods: config.hitpaySandboxMethods } : {})
      });
  }
}
