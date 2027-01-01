// Deno entrypoint. Logic lives in ../_shared/handlers/check-payment.ts (tested in Node).
// Webhook-miss fallback: the status page asks; this asks the gateway; a completed payment
// goes through apply_payment_event exactly like a webhook.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { loadConfig } from '../_shared/config.ts';
import { handleCheckPayment } from '../_shared/handlers/check-payment.ts';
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
  const deps = { store: createRpcStore(rpc), provider: createProvider(config), config };
  handler = (req) => handleCheckPayment(req, deps);
} catch (e) {
  console.error('check-payment misconfigured:', e instanceof Error ? e.message : e);
  handler = () => Promise.resolve(json({ error: 'misconfigured' }, 500));
}

Deno.serve((req) => handler(req));
