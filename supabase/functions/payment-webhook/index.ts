// Deno entrypoint. Logic lives in ../_shared/handlers/payment-webhook.ts (unit-tested in Node).
// verify_jwt is disabled for this function (config.toml): gateways cannot send a Supabase
// JWT. Authenticity comes from provider.verifyWebhook() signature checks instead.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { loadConfig } from '../_shared/config.ts';
import { handlePaymentWebhook } from '../_shared/handlers/payment-webhook.ts';
import { json } from '../_shared/http.ts';
import { createProvider } from '../_shared/providers/index.ts';
import { createRpcStore, type RpcClient } from '../_shared/store.ts';

let handler: (req: Request) => Promise<Response>;
try {
  const config = loadConfig((k) => Deno.env.get(k));
  const supabase = createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const rpc: RpcClient = { rpc: (fn, args) => supabase.rpc(fn, args) };
  const deps = { store: createRpcStore(rpc), provider: createProvider(config) };
  handler = (req) => handlePaymentWebhook(req, deps);
} catch (e) {
  console.error('payment-webhook misconfigured:', e instanceof Error ? e.message : e);
  handler = () => Promise.resolve(json({ error: 'misconfigured' }, 500));
}

Deno.serve((req) => handler(req));
