import type { FunctionConfig } from '../config.ts';
import { ChipProvider } from './chip.ts';
import { HitPayProvider } from './hitpay.ts';
import { MockProvider } from './mock.ts';
import type { PaymentProvider } from './types.ts';

export * from './types.ts';
export { MockProvider, signMockPayload, MOCK_SIGNATURE_HEADER, MOCK_REF_PATTERN } from './mock.ts';

export function createProvider(config: FunctionConfig): PaymentProvider {
  switch (config.paymentProvider) {
    case 'mock':
      return new MockProvider({ secret: config.mockWebhookSecret ?? '', siteUrl: config.siteUrl });
    case 'chip':
      return new ChipProvider({});
    case 'hitpay':
      return new HitPayProvider({});
  }
}
