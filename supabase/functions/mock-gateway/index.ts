// DEV ONLY. Deno entrypoint for the fake gateway (see ../_shared/handlers/mock-gateway.ts).
// Responds 404 unless ALLOW_MOCK_PAYMENTS=true. Do not deploy with that flag in production.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { loadConfig } from '../_shared/config.ts';
import { handleMockGateway } from '../_shared/handlers/mock-gateway.ts';
import { json } from '../_shared/http.ts';
import { createRpcStore, type RpcClient } from '../_shared/store.ts';

let handler: (req: Request) => Promise<Response>;
try {
  const config = loadConfig((k) => Deno.env.get(k));
  const supabase = createClient(config.supabaseUrl, config.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false }
  });
  const rpc: RpcClient = { rpc: (fn, args) => supabase.rpc(fn, args) };
  const deps = { store: createRpcStore(rpc), config };
  handler = (req) => handleMockGateway(req, deps);
} catch (e) {
  console.error('mock-gateway misconfigured:', e instanceof Error ? e.message : e);
  handler = () => Promise.resolve(json({ error: 'not_found' }, 404));
}

Deno.serve((req) => handler(req));
