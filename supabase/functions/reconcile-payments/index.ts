// Deno entrypoint. Logic lives in ../_shared/handlers/reconcile-payments.ts (tested in Node).
// verify_jwt is off for this function (config.toml) because the handler does more: it asks
// Supabase Auth who the token belongs to and requires app_metadata.role = 'owner'.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { loadConfig } from '../_shared/config.ts';
import { handleReconcilePayments } from '../_shared/handlers/reconcile-payments.ts';
import { json } from '../_shared/http.ts';
import type { GetUser } from '../_shared/owner.ts';
import { createProvider } from '../_shared/providers/index.ts';
import { createRpcStore, type RpcClient } from '../_shared/store.ts';

let handler: (req: Request) => Promise<Response>;
try {
  const config = loadConfig((k) => Deno.env.get(k));
  const supabase = createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const rpc: RpcClient = { rpc: (fn, args) => supabase.rpc(fn, args) };
  const getUser: GetUser = async (token) => {
    const { data, error } = await supabase.auth.getUser(token);
    // 4xx: Auth refuses the token. Anything else (Auth down) is our problem: a 500.
    if (error && !(error.status && error.status >= 400 && error.status < 500)) throw error;
    return error ? null : data.user;
  };
  const deps = { store: createRpcStore(rpc), provider: createProvider(config), getUser, config };
  handler = (req) => handleReconcilePayments(req, deps);
} catch (e) {
  console.error('reconcile-payments misconfigured:', e instanceof Error ? e.message : e);
  handler = () => Promise.resolve(json({ error: 'misconfigured' }, 500));
}

Deno.serve((req) => handler(req));
