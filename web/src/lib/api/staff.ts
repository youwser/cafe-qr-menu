/**
 * Staff (owner) API backed by Supabase. supabase-js is loaded lazily so it never ships
 * in the customer bundle. The owner is a Supabase Auth user whose app_metadata.role is
 * 'owner' (set with the service role / SQL — see README). Reads go through RLS (owner
 * sees PAID orders only); every write is an owner RPC that re-checks the role.
 *
 * Implements StaffApi (#lib/staff/types.ts). UI code must not import this file
 * directly: use loadStaffApi() from #lib/staff/api.ts.
 */
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '#lib/config.ts';
import { isOrderErrorCode } from '#lib/shared.ts';
import type { OrderStatus } from '#lib/status.ts';
import {
  StaffError,
  type BoardItem,
  type BoardOrder,
  type CashOrderResult,
  type DayStats,
  type StaffApi,
  type StaffMenu,
  type StaffSession
} from '#lib/staff/types.ts';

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

function toStaffSession(s: Session | null): StaffSession | null {
  if (!s) return null;
  return { email: s.user.email ?? '', isOwner: isOwner(s) };
}

interface RawError {
  message?: string;
  code?: string;
  hint?: string | null;
  details?: string | null;
}

/** Map a PostgREST/Auth error to a safe StaffError. Raw DB text is never surfaced. */
export function toStaffError(e: RawError | null | undefined, status?: number): StaffError {
  const msg = e?.message ?? '';
  if (e?.hint === 'order_error' && isOrderErrorCode(msg)) {
    return new StaffError(msg, e.details || undefined);
  }
  if (status === 401 || e?.code === 'PGRST301' || e?.code === 'PGRST303' || /jwt/i.test(msg)) {
    return new StaffError('auth');
  }
  if (e?.hint === 'owner_only' || e?.code === '42501' || status === 403) {
    return new StaffError('forbidden');
  }
  if (/failed to fetch|network|load failed/i.test(msg)) return new StaffError('network');
  return new StaffError('unknown');
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  const sb = await getStaffClient();
  let res;
  try {
    res = await sb.rpc(fn, args);
  } catch {
    throw new StaffError('network');
  }
  if (res.error) throw toStaffError(res.error, res.status);
  return res.data as T;
}

const ORDER_COLUMNS =
  'id,order_no,business_date,status,payment_method,total_sen,pickup_name,note,created_at,paid_at,status_updated_at,cash_pending,' +
  'order_items(line_no,item_id,name,unit_price_sen,qty,options,note,line_total_sen)';

type OrderRow = Omit<BoardOrder, 'items'> & { order_items: BoardItem[] | null };

function toBoardOrder(r: OrderRow): BoardOrder {
  const { order_items, ...rest } = r;
  return { ...rest, items: [...(order_items ?? [])].sort((a, b) => a.line_no - b.line_no) };
}

async function selectOrders(filter: string): Promise<BoardOrder[]> {
  const sb = await getStaffClient();
  let res;
  try {
    res = await sb.from('orders').select(ORDER_COLUMNS).or(filter).order('paid_at');
  } catch {
    throw new StaffError('network');
  }
  if (res.error) throw toStaffError(res.error, res.status);
  return (res.data as unknown as OrderRow[]).map(toBoardOrder);
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function checkDate(d: string): string {
  if (!DATE_RE.test(d)) throw new StaffError('unknown', 'bad date');
  return d;
}

export function createSupabaseStaffApi(): StaffApi {
  return {
    demo: false,

    async getSession() {
      const sb = await getStaffClient();
      const { data } = await sb.auth.getSession();
      return toStaffSession(data.session);
    },

    async signIn(email, password) {
      const sb = await getStaffClient();
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error || !data.session) throw new StaffError('auth');
      return toStaffSession(data.session)!;
    },

    async signOut() {
      await (await getStaffClient()).auth.signOut();
    },

    onAuthChange(cb) {
      let unsub: (() => void) | null = null;
      let closed = false;
      void getStaffClient().then((sb) => {
        if (closed) return;
        const { data } = sb.auth.onAuthStateChange((_event, session) =>
          cb(toStaffSession(session))
        );
        unsub = () => data.subscription.unsubscribe();
      });
      return () => {
        closed = true;
        unsub?.();
      };
    },

    async fetchMenu(): Promise<StaffMenu> {
      const sb = await getStaffClient();
      try {
        const [cats, items, opts, settings] = await Promise.all([
          sb.from('categories').select('id,name,sort,active').order('sort'),
          sb
            .from('menu_items')
            .select(
              'id,category_id,name,description,price_sen,has_temp,iced_only,has_size,has_sugar,has_extras,icon,sold_out,sort,active,featured'
            )
            .order('sort'),
          sb.from('option_prices').select('code,kind,price_sen,sort,active').order('sort'),
          sb.from('settings').select('business_name,online_paused,timezone').limit(1)
        ]);
        for (const r of [cats, items, opts, settings]) {
          if (r.error) throw toStaffError(r.error, r.status);
        }
        const s = (settings.data ?? [])[0] as
          { business_name: string; online_paused: boolean; timezone: string } | undefined;
        return {
          categories: cats.data ?? [],
          items: items.data ?? [],
          options: opts.data ?? [],
          businessName: s?.business_name ?? '',
          onlinePaused: s?.online_paused ?? false,
          timezone: s?.timezone ?? 'Asia/Kuala_Lumpur'
        } as StaffMenu;
      } catch (e) {
        throw e instanceof StaffError ? e : new StaffError('network');
      }
    },

    fetchBoard(today) {
      return selectOrders(
        `status.in.(received,preparing,ready),business_date.eq.${checkDate(today)}`
      );
    },

    fetchOrdersForDate(date) {
      return selectOrders(`business_date.eq.${checkDate(date)}`);
    },

    advance(orderId, from) {
      return rpc<OrderStatus>('advance_order', { p_order_id: orderId, p_from: from });
    },

    undoAdvance(orderId, current) {
      return rpc<OrderStatus>('undo_advance_order', { p_order_id: orderId, p_from: current });
    },

    async cancel(orderId) {
      const r = await rpc<{ refund_required: boolean }>('cancel_order', { p_order_id: orderId });
      return { refund_required: r.refund_required };
    },

    createCashOrder(input) {
      // Item ids, options, qty and notes only: never prices.
      return rpc<CashOrderResult>('create_cash_order', {
        p_lines: input.lines,
        p_pickup_name: input.pickupName,
        p_note: input.note,
        p_cash_received: input.cashReceived
      });
    },

    async markCashPaid(orderId) {
      await rpc<null>('mark_cash_paid', { p_order_id: orderId });
    },

    async undoMarkCashPaid(orderId) {
      await rpc<null>('undo_mark_cash_paid', { p_order_id: orderId });
    },

    async setSoldOut(itemId, soldOut) {
      await rpc<null>('set_item_sold_out', { p_item_id: itemId, p_sold_out: soldOut });
    },

    async setFeatured(itemId, featured) {
      await rpc<null>('set_item_featured', { p_item_id: itemId, p_featured: featured });
    },

    async setOnlinePaused(paused) {
      await rpc<null>('set_online_paused', { p_paused: paused });
    },

    getStats(date) {
      return rpc<DayStats>('get_today_stats', { p_date: date ? checkDate(date) : null });
    },

    subscribe({ onChange, onStatus }) {
      let closed = false;
      let cleanup: (() => void) | null = null;
      onStatus('connecting');
      void getStaffClient().then((sb) => {
        if (closed) return;
        // Realtime applies the orders_owner_read RLS policy: only PAID orders arrive.
        // Payloads are only a hint to refetch; the board never trusts them.
        const channel = sb
          .channel('staff-orders')
          .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () =>
            onChange()
          )
          .subscribe((status) => {
            if (closed) return;
            if (status === 'SUBSCRIBED') onStatus('live');
            else onStatus('offline'); // CHANNEL_ERROR | TIMED_OUT | CLOSED: supabase-js rejoins
          });
        cleanup = () => void sb.removeChannel(channel);
      });
      return () => {
        closed = true;
        cleanup?.();
      };
    }
  };
}
