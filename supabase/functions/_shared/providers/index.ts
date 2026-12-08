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
      return new HitPayProvider({});
  }
}
