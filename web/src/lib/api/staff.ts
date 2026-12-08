/**
 * Staff (owner) API. supabase-js is loaded lazily so it never ships in the
 * customer bundle. The owner is a Supabase Auth user whose app_metadata.role is
 * 'owner' (set with the service role / SQL — see README). All writes go through
 * RLS-checked RPCs (advance_order, cancel_order, create_cash_order, ...).
 */
import type { SupabaseClient, Session } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '#lib/config.ts';

let clientPromise: Promise<SupabaseClient> | null = null;

export function getStaffClient(): Promise<SupabaseClient> {
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'staff-auth' }
    })
  );
  return clientPromise;
}

export function isOwner(session: Session | null): boolean {
  return session?.user?.app_metadata?.role === 'owner';
}

export async function signIn(email: string, password: string): Promise<Session> {
  const sb = await getStaffClient();
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error || !data.session) throw error ?? new Error('no session');
  return data.session;
}

export async function signOut(): Promise<void> {
  await (await getStaffClient()).auth.signOut();
}

export async function currentSession(): Promise<Session | null> {
  const { data } = await (await getStaffClient()).auth.getSession();
  return data.session;
}

/**
 * STUB — live order board subscription. Wiring only; verify against a live project.
 * Realtime applies the orders_owner_read RLS policy, so only PAID orders arrive.
 * Feature agents: on each event, refetch the affected order (+ items) rather than
 * trusting the payload, and also refetch on reconnect / tab focus.
 */
export async function subscribeToOrders(onChange: (orderId: string) => void): Promise<() => void> {
  const sb = await getStaffClient();
  const channel = sb
    .channel('staff-orders')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, (payload) => {
      const row = (payload.new ?? payload.old) as { id?: string } | undefined;
      if (row?.id) onChange(row.id);
    })
    .subscribe();
  return () => {
    void sb.removeChannel(channel);
  };
}
