// Deno entrypoint. Logic lives in ../_shared/handlers/create-order.ts (unit-tested in Node).
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { loadConfig, requireRobotCheck } from '../_shared/config.ts';
import { handleCreateOrder } from '../_shared/handlers/create-order.ts';
import { json } from '../_shared/http.ts';
import { createProvider } from '../_shared/providers/index.ts';
import { createRpcStore, type RpcClient } from '../_shared/store.ts';

let handler: (req: Request) => Promise<Response>;
try {
  const config = loadConfig((k) => Deno.env.get(k));
  requireRobotCheck(config);
  const supabase = createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const rpc: RpcClient = { rpc: (fn, args) => supabase.rpc(fn, args) };
  const deps = { store: createRpcStore(rpc), provider: createProvider(config), config };
  handler = (req) => handleCreateOrder(req, deps);
} catch (e) {
  console.error('create-order misconfigured:', e instanceof Error ? e.message : e);
  handler = () => Promise.resolve(json({ error: 'misconfigured' }, 500));
}

Deno.serve((req) => handler(req));
