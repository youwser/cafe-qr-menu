<script lang="ts">
  import { isAllergyNote } from '../allergy.ts';
  import { tick, untrack } from 'svelte';
  import { formatSen } from '#lib/shared.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import {
    ageLabel,
    ageLevel,
    businessDate,
    clockTime,
    methodShort,
    optionSummary,
    waitLabel
  } from '../format.ts';
  import { staff } from '../store.svelte.ts';
  import type { BoardOrder } from '../types.ts';
  import Icon from './Icon.svelte';

  let {
    order,
    oncancel,
    onmarkpaid,
    onhandover,
    onrefunditem
  }: {
    order: BoardOrder;
    /** `height`: this card, to keep its place if it leaves the list. */
    oncancel: (o: BoardOrder, height: number) => void;
    /** Opens the confirm step, away from where she tapped. */
    onmarkpaid: (o: BoardOrder, tapY: number) => void;
    /** Handing over an order nobody has paid for: asks first. */
    onhandover: (o: BoardOrder, height: number) => void;
    onrefunditem: (o: BoardOrder) => void;
  } = $props();

  const open = $derived(['received', 'preparing', 'ready'].includes(order.status));
  const busy = $derived(!!staff.busy[order.id]);
  // the server lets her cancel a collected order the same day or the day after
  const refundable = $derived(
    order.status === 'collected' &&
      (order.business_date === staff.today ||
        order.business_date === businessDate(staff.now - 86_400_000, staff.tz))
  );
  const paidUndo = $derived(!!staff.paidRecent[order.id] && !order.cash_pending);
  // NEW until the owner opens or acts on it (Q15), however long it has waited
  const fresh = $derived(staff.isNew(order));
  // waiting time (Q12): only while the order is still to be made (New / Preparing);
  // a Ready order waits on the customer, not on the owner
  const making = $derived(order.status === 'received' || order.status === 'preparing');
  const level = $derived(making ? ageLevel(order.paid_at, staff.now) : 'ok');
  const age = $derived(
    making ? waitLabel(order.paid_at, staff.now) : ageLabel(order.paid_at, staff.now)
  );
  const twin = $derived(open ? staff.twins.get(order.id) : undefined);
  let menuOpen = $state(false);
  let moreBtn = $state<HTMLButtonElement | null>(null);
  const icedOnly = (itemId: string | null) =>
    !!staff.menu?.items.find((i) => i.id === itemId)?.iced_only;
  const undo = $derived(staff.undoFor(order));
  let el = $state<HTMLElement | null>(null);
  // Drop in once when a paid online order arrives live (not on load or tab switch).
  // Read once at mount (untracked): later updates must not replay the animation.
  const arrive = untrack(() => Date.now() - (staff.arrived[order.id] ?? 0) < 2000);

  /**
   * The card leaves this tab at once. If focus was in it (keyboard / Switch Control),
   * move it to the next card's main action, else to the current tab, never to <body>.
   */
  async function keepFocus(act: () => Promise<void>) {
    const card = el;
    const hadFocus = !!card && card.contains(document.activeElement);
    // the board wraps each card in a slot (for its motion): siblings are slots
    const slot = (card?.closest('.cardslot') as HTMLElement | null) ?? card;
    const sibling = (slot?.nextElementSibling ??
      slot?.previousElementSibling) as HTMLElement | null;
    const id = order.id;
    const was = order.status;
    const p = act();
    if (hadFocus) {
      await tick();
      // gone, or leaving this tab (it may still be sliding out)
      const now = staff.orders.find((o) => o.id === id)?.status;
      if (!card?.isConnected || now !== was) {
        const target =
          sibling?.querySelector<HTMLElement>('[data-testid="advance"]') ??
          document.getElementById(`tab-${staff.tab}`);
        target?.focus();
      }
    }
    await p;
  }

  /** Keyboard activation keeps the plain behaviour (focus moves to the next card). */
  const heightFor = (e: MouseEvent) => (e.detail === 0 ? 0 : (el?.offsetHeight ?? 0));
  function onAdvance(e: MouseEvent) {
    if (!staff.acceptTap(e)) return;
    const h = heightFor(e);
    if (order.status === 'ready' && order.cash_pending) return onhandover(order, h);
    void keepFocus(() => staff.advance(order, h));
  }
  function onMarkPaid(e: MouseEvent) {
    if (!staff.acceptTap(e)) return;
    staff.markSeen(order.id);
    onmarkpaid(order, e.clientY);
  }
  function onUndoPaid(e: MouseEvent) {
    if (!staff.acceptTap(e)) return;
    void staff.undoMarkPaid(order);
  }
  const gone = (l: BoardOrder['items'][number]) => l.refunded_qty ?? 0;
  /** With one thing left, giving it back is cancelling the order. */
  const canRefundItem = $derived(
    !order.cash_pending && order.items.reduce((n, l) => n + l.qty - gone(l), 0) > 1
  );
  function onRefundItem(e: MouseEvent) {
    if (!staff.acceptTap(e)) return;
    menuOpen = false;
    onrefunditem(order);
  }
  function onCancel(e: MouseEvent) {
    if (!staff.acceptTap(e)) return;
    menuOpen = false;
    oncancel(order, heightFor(e));
  }
  // Opening the menu is harmless and not a board action: no tap guard here, or the
  // quick "More → Cancel order" taps (close together) would count as a double tap.
  // The guard stays on Cancel order and on the confirm dialog.
  function onMore() {
    staff.markSeen(order.id);
    menuOpen = !menuOpen;
  }
  // the More menu closes on Escape (focus back on More) and on a tap anywhere else
  $effect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      menuOpen = false;
      moreBtn?.focus();
    };
    const onDown = (e: PointerEvent) => {
      if (!el?.querySelector('.omore')?.contains(e.target as Node)) menuOpen = false;
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown, true);
    };
  });
  function onUndo(e: MouseEvent) {
    if (!staff.acceptTap(e) || !undo) return;
    const h = heightFor(e);
    void keepFocus(() => staff.undo(order, order.status, h));
  }

  const stageKey = $derived(
    order.status === 'received'
      ? 'staff.col.new'
      : order.status === 'preparing'
        ? 'staff.col.preparing'
        : 'staff.col.ready'
  );
  const advanceKey = $derived(
    order.status === 'received'
      ? 'board.advance.received'
      : order.status === 'preparing'
        ? 'board.advance.preparing'
        : 'board.advance.ready'
  );
</script>

<!-- Tapping anywhere on a card "opens" it: the NEW tag clears (Q15). Buttons inside
     stay the keyboard path; the tap itself needs no keyboard equivalent. -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
<article
  bind:this={el}
  onclick={() => staff.markSeen(order.id)}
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
    <span class="ometa" data-level={level} data-testid="card-age">{age}</span>
    {#if open || refundable}
      <div class="omore">
        <button
          type="button"
          class="omore__btn"
          bind:this={moreBtn}
          aria-label={t('board.more', { no: order.order_no })}
          aria-haspopup="true"
          aria-expanded={menuOpen}
          aria-controls="more-{order.id}"
          data-testid="card-more"
          onclick={onMore}><Icon name="more" size={22} stroke={2} /></button
        >
        {#if menuOpen}
          <div class="omore__menu" id="more-{order.id}">
            {#if canRefundItem}
              <button type="button" class="omore__item" disabled={busy} onclick={onRefundItem}
                ><Icon name="undo" size={18} />{t('staff.refundItem.menu')}</button
              >
            {/if}
            <button type="button" class="omore__item" disabled={busy} onclick={onCancel}
              ><Icon name="close" size={18} />{open
                ? t('board.cancel')
                : t('staff.cancel.collected')}</button
            >
          </div>
        {/if}
      </div>
    {/if}
  </div>
  <div class="ocard__who">
    <p class="oname">{order.pickup_name}</p>
    <!-- NOT PAID is a solid dark-red pill with an icon: told apart from the pale Paid pill
         by lightness and shape, not by hue alone (deuteranopia, glare, arm's length) -->
    <span class="badge" class:badge--unpaid={order.cash_pending} data-testid="pay-badge"
      >{#if order.cash_pending}<Icon name="alert" size={16} stroke={2.2} />{/if}{order.cash_pending
        ? t('board.unpaid')
        : t('board.paid')} · {methodShort(order.payment_method)}</span
    >
  </div>

  {#if twin}
    <p class="otwin" data-testid="card-twin">
      <Icon name="alert" size={18} stroke={2.2} />{t('board.twin', { no: twin })}
    </p>
  {/if}
  {#if staff.tab === 'open' && open}
    <!-- in the All open list the stage is not given by the tab: say it on the card -->
    <p class="stage" data-testid="card-stage" data-stage={order.status}>{t(stageKey)}</p>
  {/if}
  <ul class="olines">
    {#each order.items as l (l.line_no)}
      {@const sub = optionSummary(l.options, { icedOnly: icedOnly(l.item_id) })}
      {@const allergy = isAllergyNote(l.note)}
      <li class:is-gone={gone(l) >= l.qty}>
        <span class="q">{l.qty - (gone(l) < l.qty ? gone(l) : 0)}×</span>
        {l.name}
        {#if gone(l) > 0}<span class="gone" data-testid="line-refunded"
            >{t('staff.refundItem.gone', { n: gone(l) })}</span
          >{/if}
        {#if sub || (l.note && !allergy)}
          <small
            >{sub}{#if sub && l.note && !allergy}&nbsp;·
            {/if}{#if l.note && !allergy}<i>“{l.note}”</i>{/if}</small
          >
        {/if}
        {#if allergy}<p class="allergy" data-testid="allergy-note">
            <Icon name="alert" size={18} stroke={2.2} /><span
              ><b>{t('board.allergy')}</b> “{l.note}”</span
            >
          </p>{/if}
      </li>
    {/each}
  </ul>
  {#if isAllergyNote(order.note)}
    <p class="allergy" data-testid="allergy-note">
      <Icon name="alert" size={18} stroke={2.2} /><span
        ><b>{t('board.allergy')}</b> “{order.note}”</span
      >
    </p>
  {:else if order.note}<p class="onote">{t('board.note', { note: order.note })}</p>{/if}
  <div class="ofoot">
    <span>{t('board.total')}</span>
    <b>{formatSen(order.total_sen)}</b>
  </div>
  {#if order.refund_sen && order.status !== 'cancelled'}
    <div class="ofoot ofoot--back" data-testid="card-refund">
      <span
        >{order.refund_status === 'done'
          ? t('staff.refundItem.givenBack')
          : t('staff.refundItem.toGiveBack')}</span
      >
      <b>−{formatSen(order.refund_sen)}</b>
    </div>
  {/if}

  {#if open}
    <div class="oact">
      <button
        type="button"
        class="s-btn s-btn--block"
        disabled={busy}
        data-testid="advance"
        onclick={onAdvance}>{t(advanceKey)}</button
      >
      {#if busy && staff.connection !== 'live'}<p class="osaving" role="status">
          {t('staff.offline.saving')}
        </p>{/if}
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
      {#if paidUndo}
        <button type="button" class="s-link oundo" disabled={busy} onclick={onUndoPaid}
          ><Icon name="undo" size={18} />{t('staff.paid.undo')}</button
        >
      {/if}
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
      {#if paidUndo}
        <button type="button" class="s-link oundo" disabled={busy} onclick={onUndoPaid}
          ><Icon name="undo" size={18} />{t('staff.paid.undo')}</button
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
  .allergy {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    margin-top: 8px;
    padding: 10px 12px;
    border: 2px solid var(--accent);
    border-radius: 12px;
    background: var(--surface);
    font-size: 1.0625rem;
    line-height: 1.4;
    color: var(--accent);
  }
  .allergy :global(svg) {
    flex: none;
    margin-top: 3px;
  }
  .allergy b {
    letter-spacing: 0.06em;
  }
  .is-gone {
    text-decoration: line-through;
    color: var(--ink2);
  }
  .gone {
    display: inline-block;
    margin-left: 6px;
    font-size: 0.875rem;
    font-weight: 600;
    color: var(--accent);
  }
  .ofoot--back {
    padding-top: 0;
    border-top: 0;
    font-size: 0.9375rem;
  }
  .ocard {
    display: flex;
    flex-direction: column;
    padding: 18px 18px 20px;
    border-radius: 24px;
    background: var(--surface);
    box-shadow: var(--shadow-soft);
  }
  .ocard.is-fresh {
    outline: 2px solid var(--caramel-2);
  }
  .ocard.is-arriving {
    animation: arrive 0.24s ease-out both;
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
    font-size: 2.125rem;
    font-weight: 500;
    letter-spacing: 0.04em;
    line-height: 1;
  }
  /* NEW is a tab on the card's top edge: the header row keeps the number, the waiting
     time and More on one line even on a narrow (3-column / portrait) card */
  .newtag {
    position: absolute;
    top: -12px;
    left: 20px;
    display: inline-grid;
    place-items: center;
    height: 26px;
    padding: 0 10px;
    box-shadow: 0 0 0 3px var(--bg);
    border-radius: var(--pill);
    background: var(--caramel);
    color: var(--ink3);
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    animation: tag 2.4s ease-in-out infinite;
  }
  .stage {
    align-self: flex-start;
    margin-top: 10px;
    padding: 2px 12px;
    border: 1.5px solid var(--ink);
    border-radius: var(--pill);
    font-size: 1rem;
    font-weight: 600;
  }
  /* never cut off: a long "5 min · waiting" drops under the number and may wrap */
  .ometa {
    margin-left: auto;
    text-align: right;
    font-size: 1rem;
    color: var(--ink2);
  }
  .ometa[data-level='warn'] {
    color: var(--amber);
    font-weight: 600;
  }
  .ometa[data-level='late'] {
    color: var(--accent);
    font-weight: 600;
  }
  /* the More button sits in the card's top-right corner, clear of the number, NEW and
     the waiting time (which wrap below it on a narrow card) */
  .ocard {
    position: relative;
  }
  .ocard__top {
    flex-wrap: wrap;
    padding-right: 40px;
  }
  .ono {
    flex: none;
  }
  .omore {
    position: absolute;
    top: 14px;
    right: 10px;
  }
  .omore__btn {
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: var(--ink2);
  }
  .omore__btn[aria-expanded='true'] {
    background: var(--oat);
    color: var(--ink);
  }
  .omore__menu {
    position: absolute;
    z-index: 3;
    top: calc(100% + 4px);
    right: 0;
    min-width: 200px;
    padding: 6px;
    border-radius: var(--radius-sm);
    background: var(--surface);
    box-shadow: 0 12px 32px rgba(58, 46, 38, 0.18);
  }
  .omore__item {
    width: 100%;
    min-height: 48px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 14px;
    border-radius: 10px;
    font-size: 1rem;
    font-weight: 500;
    color: var(--accent);
    text-align: left;
  }
  .omore__item:active {
    background: var(--accent-bg);
  }
  /* a long name or the wide NOT PAID pill: the pill moves under the name (never a
     name broken mid-word beside it) */
  .ocard__who {
    margin-top: 10px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px 12px;
  }
  .oname {
    font-size: 1.1875rem;
    font-weight: 500;
    line-height: 1.3;
    overflow-wrap: break-word;
    min-width: 0;
    max-width: 100%;
  }
  .badge {
    margin-left: auto;
  }
  .badge {
    flex: none;
    display: inline-grid;
    place-items: center;
    min-height: 30px;
    padding: 0 12px;
    border-radius: var(--pill);
    background: var(--sage);
    color: var(--moss-2);
    font-size: 1rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .badge--unpaid {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 0 12px 0 10px;
    background: var(--accent);
    color: #fff;
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .olines {
    margin-top: 10px;
    padding-top: 8px;
    border-top: 1px solid var(--line-soft);
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .olines li {
    font-size: 1.25rem;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .olines .q {
    font-weight: 700;
  }
  .olines small {
    display: block;
    font-size: 1.125rem;
    font-weight: 500;
    color: var(--ink);
  }
  .otwin {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-top: 10px;
    padding: 10px 12px;
    border: 2px solid var(--accent);
    border-radius: 14px;
    font-size: 1rem;
    font-weight: 600;
    line-height: 1.35;
  }
  .onote {
    margin-top: 8px;
    padding: 6px 12px;
    border-radius: var(--radius-sm);
    background: var(--bg);
    font-size: 1.125rem;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .osaving {
    text-align: center;
    font-weight: 600;
  }
  .ofoot {
    margin-top: 10px;
    display: flex;
    justify-content: space-between;
    font-size: 1rem;
  }
  .ofoot span {
    color: var(--ink2);
  }
  .ofoot b {
    font-weight: 600;
  }
  .oact {
    margin-top: 12px;
    display: flex;
    flex-direction: column;
    gap: 16px;
  }
  .oact :global(.s-btn),
  .odone :global(.s-btn) {
    font-size: 1rem;
  }
  /* as far from the big button as Mark paid is: no mis-tap */
  .ocancel {
    margin-top: 16px;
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
    font-size: 1rem;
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
    font-size: 1rem;
  }
  .odone__st {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
  }
  /* a live new order drops in: 240 ms ease-out, no overshoot */
  @keyframes arrive {
    from {
      transform: translateY(-16px) scale(0.97);
      opacity: 0;
    }
    to {
      transform: none;
      opacity: 1;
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
