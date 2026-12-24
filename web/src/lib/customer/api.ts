/**
 * Picks the CustomerApi implementation at BUILD time (same pattern as #lib/staff/api.ts).
 *
 * The real API (plain fetch, no supabase-js) is imported statically so customer pages
 * need no extra round trip. `import.meta.env.MODE === 'demo'` is a compile-time constant:
 * in a normal build the demo branch is dead code and Rollup drops it together with the
 * dynamic import (`npm run build` also fails if demo code reaches web/build).
 */
import * as pub from '#lib/api/public.ts';
import { isConfigured } from '#lib/config.ts';
import type { CustomerApi } from './types.ts';

const realApi: CustomerApi = {
  demo: false,
  configured: isConfigured,
  fetchMenu: pub.fetchMenu,
  fetchLiveState: pub.fetchLiveState,
  createOrder: pub.createOrder,
  getOrderStatus: pub.getOrderStatus,
  getReturnStatus: pub.getReturnStatus,
  checkPayment: pub.checkPayment,
  getMockPayment: pub.getMockPayment,
  submitMockPayment: pub.submitMockPayment
};

let api: Promise<CustomerApi> | null = null;

export function loadCustomerApi(): Promise<CustomerApi> {
  // Inline (not the DEMO const) so Vite's MODE replacement is folded right here.
  api ??=
    import.meta.env.MODE === 'demo'
      ? import('#lib/demo/customer-demo.ts').then((m) => m.createDemoCustomerApi())
      : Promise.resolve(realApi);
  return api;
}
