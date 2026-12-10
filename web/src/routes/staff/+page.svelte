<script lang="ts">
  // Order board: New / Preparing / Ready / Done. Live via Realtime (see store).
  import { formatSen } from '#lib/shared.ts';
  import { methodShort } from '#lib/staff/format.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import CashOrderSheet from '#lib/staff/components/CashOrderSheet.svelte';
  import ConfirmDialog from '#lib/staff/components/ConfirmDialog.svelte';
  import Icon from '#lib/staff/components/Icon.svelte';
  import ShiftPrompt from '#lib/staff/components/ShiftPrompt.svelte';
  import StaffHeader from '#lib/staff/components/StaffHeader.svelte';
  import OrderCard from '#lib/staff/components/OrderCard.svelte';
  import { batchSummary } from '#lib/staff/batch.ts';
  import { BOARD_TABS, ordersForTab, staff, type BoardTab } from '#lib/staff/store.svelte.ts';
  import type { BoardOrder } from '#lib/staff/types.ts';

  let cashOpen = $state(false);
  let cancelling = $state<BoardOrder | null>(null);
  let cancelBusy = $state(false);

  const list = $derived(ordersForTab(staff.orders, staff.tab, staff.today));
  // what is still to be made across New + Preparing (Q13)
  const toMake = $derived(batchSummary(staff.orders));
  const label: Record<
    BoardTab,
    'staff.col.new' | 'staff.col.preparing' | 'staff.col.ready' | 'staff.col.done'
  > = {
    new: 'staff.col.new',
    preparing: 'staff.col.preparing',
    ready: 'staff.col.ready',
    done: 'staff.col.done'
  };
  const empty = {
    new: ['board.empty.new', 'board.empty.newSub'],
    preparing: ['board.empty.preparing', 'board.empty.preparingSub'],
    ready: ['board.empty.ready', 'board.empty.readySub'],
    done: ['board.empty.done', 'board.empty.doneSub']
  } as const;

  function onTabKey(e: KeyboardEvent, i: number) {
    const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!d) return;
    const next = BOARD_TABS[(i + d + BOARD_TABS.length) % BOARD_TABS.length]!;
    staff.tab = next;
    document.getElementById(`tab-${next}`)?.focus();
  }

  // Both buttons close the dialog; a second quick tap would land on the board below.
  function cancelEyebrow(o: BoardOrder): string {
    const paid = o.cash_pending ? t('board.unpaid') : t('board.paid');
    return `${o.pickup_name} · ${paid} · ${methodShort(o.payment_method)}`;
  }

  async function confirmCancel(e?: MouseEvent) {
    if (!cancelling || cancelBusy || !staff.acceptTap(e)) return;
    cancelBusy = true;
    await staff.cancel(cancelling);
    cancelBusy = false;
    cancelling = null;
  }
</script>

<StaffHeader title={t('staff.orders')} board>
  {#if staff.shiftStarted}
    <span class="shiftpill shiftpill--on" data-testid="shift-on"
      ><span class="s-dot"></span>{t('shift.on')}</span
    >
  {:else}
    <button
      type="button"
      class="shiftpill"
      aria-label={t('shift.offAction')}
      data-testid="start-shift"
      onclick={(e) => {
        if (staff.acceptTap(e)) void staff.startShift();
      }}><span class="s-dot s-dot--hollow"></span>{t('shift.off')}</button
    >
  {/if}
  <button
    type="button"
    class="s-btn"
    data-testid="new-cash-order"
    disabled={!staff.menu}
    onclick={(e) => {
      if (staff.acceptTap(e)) cashOpen = true;
    }}><Icon name="plus" size={18} stroke={2} />{t('cash.open')}</button
  >
</StaffHeader>

<div class="s-seg stabs" role="tablist" aria-label={t('board.tabs')}>
  {#each BOARD_TABS as tab, i (tab)}
    <button
      type="button"
      role="tab"
      id="tab-{tab}"
      aria-selected={staff.tab === tab}
      aria-controls="board-panel"
      tabindex={staff.tab === tab ? 0 : -1}
      data-testid="tab-{tab}"
      onclick={() => (staff.tab = tab)}
      onkeydown={(e) => onTabKey(e, i)}
    >
      {t(label[tab])}
      {#if tab !== 'done'}<span class="n" data-testid="count-{tab}">{staff.counts[tab]}</span>{/if}
    </button>
  {/each}
</div>

<div class="ogrid" role="tabpanel" id="board-panel" aria-labelledby="tab-{staff.tab}">
  {#if !staff.loaded}
    <p class="sempty">{staff.loadError ? t('board.loadError') : t('app.loading')}</p>
  {:else}
    <!-- first full-width row of the grid: appearing with the cards, it moves nothing
         that was already on screen (no layout shift on load) -->
    {#if toMake.length}
      <section class="tomake" aria-labelledby="tomake-h" data-testid="to-make">
        <h2 class="tomake__h" id="tomake-h">{t('board.toMake')}</h2>
        <ul class="tomake__list">
          {#each toMake as l (l.key)}
            <li data-testid="to-make-item"><b>{l.qty}</b> {l.label}</li>
          {/each}
        </ul>
      </section>
    {/if}
    {#each list as order (order.id)}
      <OrderCard {order} oncancel={(o) => (cancelling = o)} />
    {:else}
      <div class="sempty">
        <b>{t(empty[staff.tab][0])}</b>{t(empty[staff.tab][1])}
      </div>
    {/each}
  {/if}
</div>

<CashOrderSheet open={cashOpen} onclose={() => (cashOpen = false)} />

<ShiftPrompt
  open={!staff.shiftStarted && !staff.shiftPromptDismissed && !cashOpen && !cancelling}
  ondismiss={() => (staff.shiftPromptDismissed = true)}
/>

<ConfirmDialog
  open={!!cancelling}
  eyebrow={cancelling ? cancelEyebrow(cancelling) : ''}
  title={t('cancel.title', { no: cancelling?.order_no ?? '' })}
  confirmLabel={t('cancel.confirm')}
  cancelLabel={t('cancel.keep')}
  busy={cancelBusy}
  onconfirm={confirmCancel}
  oncancel={(e) => {
    staff.acceptTap(e);
    cancelling = null;
  }}
>
  {#if cancelling}
    {@const total = formatSen(cancelling.total_sen)}
    <p data-testid="cancel-text">
      {cancelling.payment_method !== 'cash'
        ? t('cancel.online', { total })
        : cancelling.cash_pending
          ? t('cancel.cashPending')
          : t('cancel.cash', { total })}
    </p>
    {#if cancelling.payment_method !== 'cash'}
      <p class="confirm__sub">{t('cancel.onlineSub', { name: cancelling.pickup_name })}</p>
    {/if}
  {/if}
</ConfirmDialog>

<style>
  .shiftpill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 48px;
    padding: 0 18px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    background: transparent;
    font-size: 14px;
    color: var(--ink2);
    white-space: nowrap;
  }
  button.shiftpill:active {
    background: var(--oat);
  }
  .shiftpill--on {
    min-height: 44px;
    border-color: transparent;
    background: var(--sage);
    color: var(--moss-2);
    font-weight: 600;
  }
  .stabs {
    margin-top: 28px;
  }
  .stabs .n {
    font-size: 14px;
    font-weight: 600;
  }
  .stabs [aria-selected='true'] .n {
    display: grid;
    place-items: center;
    min-width: 24px;
    height: 24px;
    padding: 0 7px;
    border-radius: var(--pill);
    background: var(--ink);
    color: var(--surface);
    font-size: 13px;
  }
  .tomake {
    grid-column: 1 / -1;
    display: flex;
    align-items: baseline;
    gap: 16px;
  }
  .tomake__h {
    flex: none;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--label);
  }
  .tomake__list {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    list-style: none;
  }
  .tomake__list {
    row-gap: 6px;
  }
  .tomake__list li {
    display: inline-flex;
    align-items: baseline;
    gap: 5px;
    padding: 3px 12px;
    border-radius: var(--pill);
    background: var(--oat);
    font-size: 15px;
    line-height: 1.45;
  }
  .tomake__list b {
    font-weight: 700;
  }
  .ogrid {
    margin-top: 24px;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
    align-items: start;
    gap: 24px;
  }
  .sempty {
    grid-column: 1 / -1;
    padding: 120px 24px;
    text-align: center;
    color: var(--ink2);
    font-size: 16px;
  }
  .sempty b {
    display: block;
    margin-bottom: 4px;
    font-family: var(--font-head);
    font-size: 22px;
    font-weight: 500;
    color: var(--ink);
  }
  @media (max-width: 900px) {
    .ogrid {
      gap: 16px;
    }
  }
</style>
