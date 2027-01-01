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
  STAFF_ORDER_ERRORS,
  StaffError,
  type BoardItem,
  type BoardOrder,
  type CashOrderResult,
  type DayStats,
  type PaymentIssue,
  type ReconcileResult,
  type RefundOwed,
  type StaffApi,
  type UnpaidOrder,
  type StaffMenu,
  type StaffSession
} from '#lib/staff/types.ts';

let clientPromise: Promise<SupabaseClient> | null = null;
/** This tab was opened from a password email: the only time a new password may be chosen. */
let recovering = false;
const recoverySubs = new Set<() => void>();

export function getStaffClient(): Promise<SupabaseClient> {
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) => {
    const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'staff-auth' }
    });
    // listen before anything else: the event comes once, while the link is being read
    sb.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') recovering = true;
      else if (event === 'SIGNED_OUT' || event === 'USER_UPDATED') recovering = false;
      else return;
      for (const cb of recoverySubs) cb();
    });
    return sb;
  });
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
/** A call that hangs on bad signal is given up (it may or may not have reached the server). */
const RPC_TIMEOUT_MS = 15_000;

function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function toStaffError(e: RawError | null | undefined, status?: number): StaffError {
  const msg = e?.message ?? '';
  if (e?.hint === 'order_error') {
    const known = STAFF_ORDER_ERRORS.find((c) => c === msg);
    if (known || isOrderErrorCode(msg)) {
      return new StaffError(known ?? (msg as StaffError['code']), e.details || undefined);
    }
  }
  if (status === 401 || e?.code === 'PGRST301' || e?.code === 'PGRST303' || /jwt/i.test(msg)) {
    return new StaffError('auth');
  }
  if (e?.hint === 'owner_only' || e?.code === '42501' || status === 403) {
    return new StaffError('forbidden');
  }
  if (/failed to fetch|network|load failed|abort|signal timed out/i.test(msg)) {
    return new StaffError('network');
  }
  return new StaffError('unknown');
}

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  // offline: fail at once, never queue something she thinks was saved
  if (isOffline()) throw new StaffError('network');
  const sb = await getStaffClient();
  let res;
  try {
    const call = sb.rpc(fn, args);
    res = await (typeof AbortSignal.timeout === 'function'
      ? call.abortSignal(AbortSignal.timeout(RPC_TIMEOUT_MS))
      : call);
  } catch {
    throw new StaffError('network');
  }
  if (res.error) throw toStaffError(res.error, res.status);
  return res.data as T;
}

const PHOTO_BUCKET = 'menu-photos';

const ORDER_COLUMNS =
  'id,order_no,business_date,status,payment_method,total_sen,pickup_name,note,created_at,paid_at,status_updated_at,cash_pending,' +
  'refund_status,refund_sen,refund_done_sen,' +
  'order_items(line_no,item_id,name,unit_price_sen,qty,options,note,line_total_sen,refunded_qty)';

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
      if (error?.name === 'AuthRetryableFetchError') throw new StaffError('network');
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
              'id,category_id,name,description,allergens,price_sen,has_temp,iced_only,has_size,has_sugar,has_extras,icon,sold_out,sort,active,featured,image_url'
            )
            .order('sort'),
          sb
            .from('option_prices')
            .select('code,kind,price_sen,sort,active,allergens')
            .order('sort'),
          sb
            .from('settings')
            .select(
              'business_name,online_paused,timezone,online_hours,opening_hours,location,location_url,contact_phone'
            )
            .limit(1)
        ]);
        for (const r of [cats, items, opts, settings]) {
          if (r.error) throw toStaffError(r.error, r.status);
        }
        const s = (settings.data ?? [])[0] as
          | (StaffMenu['shop'] & {
              business_name: string;
              online_paused: boolean;
              timezone: string;
            })
          | undefined;
        return {
          categories: cats.data ?? [],
          items: items.data ?? [],
          options: opts.data ?? [],
          businessName: s?.business_name ?? '',
          onlinePaused: s?.online_paused ?? false,
          timezone: s?.timezone ?? 'Asia/Kuala_Lumpur',
          shop: {
            online_hours: s?.online_hours ?? null,
            opening_hours: s?.opening_hours ?? null,
            location: s?.location ?? null,
            location_url: s?.location_url ?? null,
            contact_phone: s?.contact_phone ?? null
          }
        } as StaffMenu;
      } catch (e) {
        throw e instanceof StaffError ? e : new StaffError('network');
      }
    },

    fetchBoard(today) {
      return selectOrders(
        // open orders of any day, today's, and cash still not paid from earlier days
        `status.in.(received,preparing,ready),business_date.eq.${checkDate(today)},` +
          'and(cash_pending.eq.true,status.neq.cancelled)'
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
        p_cash_received: input.cashReceived,
        p_request_id: input.requestId ?? null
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

    async refundItem(orderId, lineNo, qty, already) {
      await rpc<unknown>('refund_order_item', {
        p_order_id: orderId,
        p_line_no: lineNo,
        p_qty: qty,
        p_already: already
      });
    },

    async uploadMenuPhoto(photo) {
      if (isOffline()) throw new StaffError('network');
      const bucket = (await getStaffClient()).storage.from(PHOTO_BUCKET);
      // a new name each time: phones may keep a photo for a year
      const name = `${crypto.randomUUID()}.jpg`;
      const { error } = await bucket.upload(name, photo, {
        contentType: 'image/jpeg',
        cacheControl: '31536000'
      });
      if (error) throw toStaffError(error, Number((error as { statusCode?: string }).statusCode));
      return bucket.getPublicUrl(name).data.publicUrl;
    },

    async removeMenuPhoto(photoUrl) {
      const name = photoUrl.split(`/object/public/${PHOTO_BUCKET}/`)[1];
      if (name) await (await getStaffClient()).storage.from(PHOTO_BUCKET).remove([name]);
    },

    async markRefundDone(orderId) {
      await rpc<null>('mark_refund_done', { p_order_id: orderId });
    },

    async undoMarkRefundDone(orderId) {
      await rpc<null>('undo_mark_refund_done', { p_order_id: orderId });
    },

    async listRefundsOwed() {
      return (await rpc<RefundOwed[] | null>('list_refunds_owed', {})) ?? [];
    },

    async listUnpaidOrders() {
      return (await rpc<UnpaidOrder[] | null>('list_unpaid_orders', {})) ?? [];
    },

    async listPaymentIssues() {
      return (await rpc<PaymentIssue[] | null>('list_payment_issues', {})) ?? [];
    },

    async resolvePaymentIssue(id) {
      await rpc<null>('resolve_payment_issue', { p_id: id });
    },

    saveMenuItem(item) {
      return rpc<string>('save_menu_item', { p_item: item });
    },

    async saveOptionPrice(code, priceSen, allergens, active) {
      await rpc<null>('save_option_price', {
        p_code: code,
        p_price_sen: priceSen,
        p_allergens: allergens,
        p_active: active
      });
    },

    async saveShopSettings(patch) {
      await rpc<null>('save_shop_settings', { p: patch });
    },

    async reconcilePayments(orderId) {
      if (isOffline()) throw new StaffError('network');
      const sb = await getStaffClient();
      // invoke() sends the signed-in owner's token
      const { data, error } = await sb.functions.invoke('reconcile-payments', {
        body: orderId ? { order_id: orderId } : {}
      });
      if (error) {
        const status = (error as { context?: { status?: number } }).context?.status;
        if (error.name === 'FunctionsFetchError') throw new StaffError('network');
        if (status === 401) throw new StaffError('auth');
        if (status === 403) throw new StaffError('forbidden');
        throw new StaffError('unknown');
      }
      return data as ReconcileResult;
    },

    async requestPasswordReset(email, redirectTo) {
      const sb = await getStaffClient();
      const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo });
      if (error) {
        throw new StaffError(
          error.name === 'AuthRetryableFetchError' ? 'network' : 'unknown',
          error.code
        );
      }
    },

    onRecovery(cb) {
      const tell = () => cb(recovering);
      recoverySubs.add(tell);
      tell();
      return () => recoverySubs.delete(tell);
    },

    async updatePassword(password) {
      const sb = await getStaffClient();
      const { error } = await sb.auth.updateUser({ password });
      if (error) {
        throw new StaffError(
          error.name === 'AuthRetryableFetchError' ? 'network' : 'unknown',
          error.code
        );
      }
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
