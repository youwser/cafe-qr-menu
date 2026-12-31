import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StaffError } from '#lib/staff/types.ts';

const rpcCalls: [string, Record<string, unknown>][] = [];
let rpcResult: { data?: unknown; error?: unknown; status?: number } = { data: null };
const invoke = vi.fn();
const reset = vi.fn(async () => ({ error: null }));

vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    rpc: (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push([fn, args]);
      const p = Promise.resolve(rpcResult);
      return Object.assign(p, { abortSignal: () => p });
    },
    functions: { invoke },
    auth: { resetPasswordForEmail: reset, onAuthStateChange: () => {} }
  })
}));
const { createSupabaseStaffApi } = await import('./staff.ts');
const api = createSupabaseStaffApi();

beforeEach(() => {
  rpcCalls.length = 0;
  rpcResult = { data: null };
  invoke.mockReset();
});

describe('real staff adapter: contract calls', () => {
  it('uses the contract RPC names and arguments', async () => {
    await api.markRefundDone('o1');
    await api.undoMarkRefundDone('o1');
    rpcResult = { data: [] };
    await api.listRefundsOwed();
    await api.listUnpaidOrders();
    await api.listPaymentIssues();
    await api.resolvePaymentIssue('p1');
    await api.saveOptionPrice('oat_milk', 250, null, true);
    await api.saveShopSettings({ business_name: 'X' });
    await api.createCashOrder({
      lines: [],
      pickupName: null,
      note: null,
      cashReceived: true,
      requestId: 'r1'
    });
    expect(rpcCalls).toEqual([
      ['mark_refund_done', { p_order_id: 'o1' }],
      ['undo_mark_refund_done', { p_order_id: 'o1' }],
      ['list_refunds_owed', {}],
      ['list_unpaid_orders', {}],
      ['list_payment_issues', {}],
      ['resolve_payment_issue', { p_id: 'p1' }],
      [
        'save_option_price',
        { p_code: 'oat_milk', p_price_sen: 250, p_allergens: null, p_active: true }
      ],
      ['save_shop_settings', { p: { business_name: 'X' } }],
      [
        'create_cash_order',
        {
          p_lines: [],
          p_pickup_name: null,
          p_note: null,
          p_cash_received: true,
          p_request_id: 'r1'
        }
      ]
    ]);
  });

  it('keeps the new order_error codes', async () => {
    rpcResult = { error: { message: 'invalid_menu_item', hint: 'order_error' }, status: 400 };
    await expect(api.saveOptionPrice('x', 1, null, true)).rejects.toMatchObject({
      code: 'invalid_menu_item'
    });
  });

  it('reconcile calls the edge function; a failed fetch is a network error', async () => {
    invoke.mockResolvedValueOnce({ data: { checked: 2, paid: 1 }, error: null });
    expect(await api.reconcilePayments()).toEqual({ checked: 2, paid: 1 });
    expect(invoke.mock.calls[0]![0]).toBe('reconcile-payments');
    expect(invoke.mock.calls[0]![1].body).toEqual({});
    invoke.mockResolvedValueOnce({ data: { checked: 1, paid: 0, state: 'unpaid' }, error: null });
    await api.reconcilePayments('o1');
    expect(invoke.mock.calls[1]![1].body).toEqual({ order_id: 'o1' });
    invoke.mockResolvedValueOnce({ data: null, error: { name: 'FunctionsFetchError' } });
    await expect(api.reconcilePayments()).rejects.toEqual(new StaffError('network'));
  });

  it("asks Supabase for a reset link that comes back to the app's sign-in page", async () => {
    await api.requestPasswordReset(' a@b.my ', 'https://shop.example/staff/login?reset=1');
    expect(reset).toHaveBeenCalledWith('a@b.my', {
      redirectTo: 'https://shop.example/staff/login?reset=1'
    });
  });
});
