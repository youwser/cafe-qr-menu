<script lang="ts">
  // Order board: New / Preparing / Ready / Done. Live via Realtime (see store).
  import { formatSen } from '#lib/shared.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import CashOrderSheet from '#lib/staff/components/CashOrderSheet.svelte';
  import ConfirmDialog from '#lib/staff/components/ConfirmDialog.svelte';
  import Icon from '#lib/staff/components/Icon.svelte';
  import OrderCard from '#lib/staff/components/OrderCard.svelte';
  import { BOARD_TABS, ordersForTab, staff, type BoardTab } from '#lib/staff/store.svelte.ts';
  import type { BoardOrder } from '#lib/staff/types.ts';

  let cashOpen = $state(false);
  let cancelling = $state<BoardOrder | null>(null);
  let cancelBusy = $state(false);

  const list = $derived(ordersForTab(staff.orders, staff.tab, staff.today));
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
  async function confirmCancel(e?: MouseEvent) {
    if (!cancelling || cancelBusy || !staff.acceptTap(e)) return;
    cancelBusy = true;
    await staff.cancel(cancelling);
    cancelBusy = false;
    cancelling = null;
  }
</script>

<div class="headrow">
  <div>
    <h1>{t('staff.orders')}</h1>
    <p class="note">{t('staff.boardHint')}</p>
  </div>
  <button
    type="button"
    class="btn btn--primary btn--cash"
    data-testid="new-cash-order"
    disabled={!staff.menu}
    onclick={(e) => {
      if (staff.acceptTap(e)) cashOpen = true;
    }}><Icon name="cash" />{t('cash.open')}</button
  >
</div>

<div class="stabs" role="tablist" aria-label={t('board.tabs')}>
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
      <span class="n" class:hot={tab === 'new' && staff.counts.new > 0} data-testid="count-{tab}"
        >{staff.counts[tab]}</span
      >
      {t(label[tab])}
    </button>
  {/each}
</div>

<div class="ogrid" role="tabpanel" id="board-panel" aria-labelledby="tab-{staff.tab}">
  {#if !staff.loaded}
    <p class="sempty">{staff.loadError ? t('board.loadError') : t('app.loading')}</p>
  {:else}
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

<ConfirmDialog
  open={!!cancelling}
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
  {/if}
</ConfirmDialog>

<style>
  .headrow {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    margin-bottom: 16px;
  }
  h1 {
    font-size: 22px;
    font-weight: 500;
  }
  .headrow .note {
    margin-top: 2px;
  }
  .btn--cash {
    min-height: 56px;
    font-size: 17px;
    padding: 0 22px;
  }
  .stabs {
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
    overflow: hidden;
  }
  .stabs button {
    min-height: 64px;
    padding: 6px 4px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    line-height: 1.25;
    border-right: 1px solid var(--line);
    color: var(--ink2);
    font-size: 15px;
  }
  .stabs button:last-child {
    border-right: 0;
  }
  .stabs .n {
    font-size: 22px;
    font-weight: 500;
    color: var(--ink);
  }
  .stabs button[aria-selected='true'] {
    background: var(--ink);
    color: #fff;
  }
  .stabs button[aria-selected='true'] .n {
    color: #fff;
  }
  .stabs .n.hot {
    color: var(--accent);
  }
  .stabs button[aria-selected='true'] .n.hot {
    color: #fff;
  }
  .ogrid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
    align-items: start;
    gap: 12px;
    margin-top: 16px;
  }
  .sempty {
    grid-column: 1 / -1;
    padding: 56px 24px;
    text-align: center;
    border: 1px dashed var(--line);
    border-radius: var(--r);
    color: var(--ink2);
  }
  .sempty b {
    display: block;
    color: var(--ink);
    font-weight: 500;
    margin-bottom: 4px;
  }
</style>
