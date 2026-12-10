<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { formatSen } from '#lib/shared.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { ageLabel, clockTime, methodShort, minutesSince, optionSummary } from '../format.ts';
  import { staff } from '../store.svelte.ts';
  import type { BoardOrder } from '../types.ts';
  import Icon from './Icon.svelte';

  let { order, oncancel }: { order: BoardOrder; oncancel: (o: BoardOrder) => void } = $props();

  const open = $derived(['received', 'preparing', 'ready'].includes(order.status));
  const busy = $derived(!!staff.busy[order.id]);
  const fresh = $derived(order.status === 'received' && minutesSince(order.paid_at, staff.now) < 3);
  const late = $derived(open && minutesSince(order.paid_at, staff.now) >= 15);
  const icedOnly = (itemId: string | null) =>
    !!staff.menu?.items.find((i) => i.id === itemId)?.iced_only;
  const undo = $derived(staff.undoFor(order));
  let el = $state<HTMLElement | null>(null);
  // Spring in once when a paid online order arrives live (not on load or tab switch).
  // Read once at mount (untracked): later updates must not replay the animation.
  const arrive = untrack(() => Date.now() - (staff.arrived[order.id] ?? 0) < 2000);

  /**
   * The card leaves this tab at once. If focus was in it (keyboard / Switch Control),
   * move it to the next card's main action, else to the current tab, never to <body>.
   */
  async function keepFocus(act: () => Promise<void>) {
    const card = el;
    const hadFocus = !!card && card.contains(document.activeElement);
    const sibling = (card?.nextElementSibling ??
      card?.previousElementSibling) as HTMLElement | null;
    const p = act();
    if (hadFocus) {
      await tick();
      if (!card?.isConnected) {
        const target =
          sibling?.querySelector<HTMLElement>('[data-testid="advance"]') ??
          document.getElementById(`tab-${staff.tab}`);
        target?.focus();
      }
    }
    await p;
  }

  function onAdvance(e: MouseEvent) {
    if (!staff.acceptTap(e)) return;
    void keepFocus(() => staff.advance(order));
  }
  function onMarkPaid(e: MouseEvent) {
    if (!staff.acceptTap(e)) return;
    void staff.markPaid(order);
  }
  function onCancel(e: MouseEvent) {
    if (!staff.acceptTap(e)) return;
    oncancel(order);
  }
  function onUndo(e: MouseEvent) {
    if (!staff.acceptTap(e) || !undo) return;
    void keepFocus(() => staff.undo(order, order.status));
  }

  const advanceKey = $derived(
    order.status === 'received'
      ? 'board.advance.received'
      : order.status === 'preparing'
        ? 'board.advance.preparing'
        : 'board.advance.ready'
  );
</script>

<article
  bind:this={el}
  class="ocard"
  class:is-fresh={fresh}
  class:is-arriving={arrive}
  class:is-cancelled={order.status === 'cancelled'}
  aria-labelledby="h-{order.id}"
  data-testid="order-card"
  data-order-no={order.order_no}
>
  <div class="ocard__top">
    <h2 class="ono" id="h-{order.id}">{order.order_no}</h2>
    {#if fresh}<span class="newtag">{t('board.newTag')}</span>{/if}
    <span class="ometa" class:is-late={late}>{ageLabel(order.paid_at, staff.now)}</span>
  </div>
  <div class="ocard__who">
    <p class="oname">{order.pickup_name}</p>
    <span class="badge" class:badge--unpaid={order.cash_pending} data-testid="pay-badge"
      >{order.cash_pending ? t('board.unpaid') : t('board.paid')} · {methodShort(
        order.payment_method
      )}</span
    >
  </div>

  <ul class="olines">
    {#each order.items as l (l.line_no)}
      {@const sub = optionSummary(l.options, { icedOnly: icedOnly(l.item_id) })}
      <li>
        <span class="q">{l.qty}×</span>
        {l.name}
        {#if sub || l.note}
          <small
            >{sub}{#if sub && l.note}&nbsp;·
            {/if}{#if l.note}<i>“{l.note}”</i>{/if}</small
          >
        {/if}
      </li>
    {/each}
  </ul>
  {#if order.note}<p class="onote">{t('board.note', { note: order.note })}</p>{/if}
  <div class="ofoot">
    <span>{t('board.total')}</span>
    <b>{formatSen(order.total_sen)}</b>
  </div>

  {#if open}
    <div class="oact">
      <button
        type="button"
        class="s-btn s-btn--block"
        disabled={busy}
        data-testid="advance"
        onclick={onAdvance}>{t(advanceKey)}</button
      >
      {#if order.cash_pending}
        <button
          type="button"
          class="s-btn s-btn--ghost s-btn--block"
          disabled={busy}
          onclick={onMarkPaid}
          >{t('board.markPaidAmount', { price: formatSen(order.total_sen) })}</button
        >
      {/if}
    </div>
    <div class="ocancel">
      <button type="button" class="s-link" disabled={busy} onclick={onCancel}
        >{t('board.cancel')}</button
      >
      {#if undo}
        <button
          type="button"
          class="s-link oundo"
          disabled={busy}
          data-testid="card-undo"
          onclick={onUndo}
          ><Icon name="undo" size={18} />{t('board.undoTo', {
            status: t(`status.${undo.from}`)
          })}</button
        >
      {/if}
    </div>
  {:else}
    <div class="odone">
      <span class="odone__st">
        {#if order.status === 'cancelled'}
          <Icon name="close" size={18} />{t('board.cancelledAt', {
            time: clockTime(order.status_updated_at, staff.tz)
          })}
        {:else}
          <Icon name="check" size={18} />{t('board.completedAt', {
            time: clockTime(order.status_updated_at, staff.tz)
          })}
        {/if}
      </span>
      {#if undo}
        <button
          type="button"
          class="s-link oundo"
          disabled={busy}
          data-testid="card-undo"
          onclick={onUndo}
          ><Icon name="undo" size={18} />{t('board.undoTo', {
            status: t(`status.${undo.from}`)
          })}</button
        >
      {/if}
      {#if order.cash_pending && order.status !== 'cancelled'}
        <button
          type="button"
          class="s-btn s-btn--ghost s-btn--block"
          disabled={busy}
          onclick={onMarkPaid}
          >{t('board.markPaidAmount', { price: formatSen(order.total_sen) })}</button
        >
      {/if}
    </div>
  {/if}
</article>

<style>
  .ocard {
    display: flex;
    flex-direction: column;
    padding: 24px;
    border-radius: 24px;
    background: var(--surface);
    box-shadow: var(--shadow-soft);
  }
  .ocard.is-fresh {
    outline: 2px solid var(--caramel-2);
  }
  .ocard.is-arriving {
    animation: arrive 0.7s cubic-bezier(0.3, 1.3, 0.5, 1) both;
  }
  .ocard.is-cancelled {
    background: var(--oat);
    box-shadow: none;
  }
  .ocard__top {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .ono {
    font-family: var(--font-head);
    font-size: 34px;
    font-weight: 500;
    letter-spacing: 0.04em;
    line-height: 1;
  }
  .newtag {
    display: inline-grid;
    place-items: center;
    height: 24px;
    padding: 0 9px;
    border-radius: var(--pill);
    background: var(--caramel);
    color: var(--ink3);
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    animation: tag 2.4s ease-in-out infinite;
  }
  .ometa {
    margin-left: auto;
    font-size: 13px;
    color: var(--ink2);
    white-space: nowrap;
  }
  .ometa.is-late {
    color: var(--accent);
    font-weight: 600;
  }
  .ocard__who {
    margin-top: 10px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  .oname {
    font-size: 17px;
    font-weight: 500;
    line-height: 1.3;
    overflow-wrap: anywhere;
    min-width: 0;
  }
  .badge {
    flex: none;
    display: inline-grid;
    place-items: center;
    min-height: 26px;
    padding: 0 10px;
    border-radius: var(--pill);
    background: var(--sage);
    color: var(--moss-2);
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .badge--unpaid {
    background: var(--accent-bg);
    color: var(--accent);
  }
  .olines {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--line-soft);
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .olines li {
    font-size: 16px;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .olines .q {
    font-weight: 600;
  }
  .olines small {
    display: block;
    margin-top: 2px;
    font-size: 13px;
    color: var(--ink2);
  }
  .onote {
    margin-top: 14px;
    padding: 10px 14px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-size: 14px;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .ofoot {
    margin-top: 16px;
    display: flex;
    justify-content: space-between;
    font-size: 15px;
  }
  .ofoot span {
    color: var(--ink2);
  }
  .ofoot b {
    font-weight: 600;
  }
  .oact {
    margin-top: 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .ocancel {
    margin-top: 4px;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
  }
  .ocancel .s-link {
    flex: 1;
  }
  .oundo {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    color: var(--ink);
    font-weight: 600;
  }
  .odone {
    margin-top: 16px;
    padding-top: 14px;
    border-top: 1px solid var(--line-soft);
    display: flex;
    flex-direction: column;
    gap: 8px;
    color: var(--ink2);
    font-size: 15px;
  }
  .odone__st {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
  }
  @keyframes arrive {
    0% {
      transform: translateY(-16px) scale(0.97);
      opacity: 0;
    }
    60% {
      transform: translateY(2px) scale(1.005);
      opacity: 1;
    }
    100% {
      transform: none;
    }
  }
  @keyframes tag {
    0%,
    100% {
      background: var(--caramel);
    }
    50% {
      background: var(--caramel-2);
    }
  }
</style>
