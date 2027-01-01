<script lang="ts">
  // Order board: New / Preparing / Ready / Done. Live via Realtime (see store).
  // Motion (#lib/motion.ts rules, all off under reduced motion):
  //   - when the list changes, the other cards glide to their new places (glide: sideways
  //     within a row, up/down within a column; a card wrapping to another row fades in
  //     at its new place instead of crossing its neighbours; capped per tap);
  //   - a card that moves on slides out towards its next tab, one sent back (Undo) slides
  //     out towards the previous tab, and a card coming back by Undo slides in from the
  //     tab it came from, into its old place (cards stay sorted by payment time);
  //   - switching tabs is instant (the list is rebuilt, nothing slides).
  // A leaving card takes no taps (pointer-events in its keyframes: an Undo within the exit
  // gets the same element back, so the transitions change nothing else on it).
  import { untrack } from 'svelte';
  import { formatSen } from '#lib/shared.ts';
  import { resolve } from '$app/paths';
  import { glide, MOTION, ms } from '#lib/motion.ts';
  import type { OrderStatus } from '#lib/status.ts';
  import { ageLevel, methodShort, waitLabel } from '#lib/staff/format.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import CashOrderSheet from '#lib/staff/components/CashOrderSheet.svelte';
  import RefundItemDialog from '#lib/staff/components/RefundItemDialog.svelte';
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
  let resuming = $state(false);
  let cancelHeight = 0;
  /** The order waiting for "yes, I have the cash". */
  let paying = $state<BoardOrder | null>(null);
  let payPlace = $state<'top' | 'bottom'>('top');

  // the list for this tab, plus the places held for cards that just left it
  const list = $derived.by(() => {
    const live = ordersForTab(staff.orders, staff.tab, staff.today);
    const held = Object.values(staff.holds).filter((h) => h.tab === staff.tab);
    if (!held.length) return live.map((order) => ({ order, held: null }));
    const rows = [
      ...live
        .filter((o) => !staff.holds[o.id] || staff.holds[o.id]!.tab !== staff.tab)
        .map((order) => ({ order, held: null })),
      ...held.map((h) => ({ order: h.order, held: h }))
    ];
    return rows.sort((a, b) =>
      staff.tab === 'done'
        ? b.order.status_updated_at.localeCompare(a.order.status_updated_at)
        : a.order.paid_at.localeCompare(b.order.paid_at)
    );
  });

  // New orders that are out of sight below: say so (nothing moves to make room).
  let belowCount = $state(0);
  function checkBelow() {
    const sc = document.querySelector('[data-testid="board-scroll"]');
    if (!sc) return;
    const limit = sc.getBoundingClientRect().bottom - 60;
    belowCount = [...sc.querySelectorAll('.ocard.is-fresh')].filter(
      (c) => c.getBoundingClientRect().top > limit
    ).length;
  }
  $effect(() => {
    const sc = document.querySelector('[data-testid="board-scroll"]');
    sc?.addEventListener('scroll', checkBelow, { passive: true });
    window.addEventListener('resize', checkBelow);
    return () => {
      sc?.removeEventListener('scroll', checkBelow);
      window.removeEventListener('resize', checkBelow);
    };
  });
  $effect(() => {
    void list;
    void staff.seen;
    const raf = requestAnimationFrame(checkBelow);
    return () => cancelAnimationFrame(raf);
  });
  function showBelow(e: MouseEvent) {
    if (!staff.acceptTap(e)) return;
    const sc = document.querySelector('[data-testid="board-scroll"]');
    const limit = sc?.getBoundingClientRect().bottom ?? 0;
    [...(sc?.querySelectorAll('.ocard.is-fresh') ?? [])]
      .find((c) => c.getBoundingClientRect().top > limit - 60)
      ?.scrollIntoView({ block: 'center' });
  }

  // ---- card motion ----------------------------------------------------------------
  const RANK: Partial<Record<OrderStatus, number>> = {
    received: 0,
    preparing: 1,
    ready: 2,
    collected: 3,
    cancelled: 3
  };
  const TAB_RANK: Record<BoardTab, number> = { open: 0, new: 0, preparing: 1, ready: 2, done: 3 };
  // statuses before / after the latest change (read by the transitions below, which run
  // during the DOM update that follows the change)
  let before = new Map<string, OrderStatus>();
  let after = new Map<string, OrderStatus>();
  $effect.pre(() => {
    const next = new Map(staff.orders.map((o) => [o.id, o.status] as const));
    before = after;
    after = next;
  });
  /** -1: towards the tabs on the left, +1: the right, 0: neither (cancelled, new). */
  function side(status: OrderStatus | undefined): number {
    const r = status === undefined ? undefined : RANK[status];
    return r === undefined ? 0 : Math.sign(r - TAB_RANK[staff.tab]);
  }
  const SHIFT = 56;
  function cardIn(_node: Element, { id }: { id: string }) {
    const d = side(before.get(id));
    if (!d) return { duration: 0 };
    return {
      duration: ms(MOTION.enter),
      easing: MOTION.easeOut,
      css: (t: number, u: number) => `transform: translateX(${u * d * SHIFT}px); opacity: ${t}`
    };
  }
  function cardOut(_node: Element, { id }: { id: string }) {
    const d = side(after.get(id));
    return {
      duration: ms(MOTION.exit),
      easing: MOTION.easeOut,
      css: (t: number, u: number) =>
        (d
          ? `transform: translateX(${u * d * SHIFT}px); opacity: ${t}`
          : `transform: scale(${0.96 + 0.04 * t}); opacity: ${t}`) + '; pointer-events: none'
    };
  }
  // what is still to be made across New + Preparing (Q13): shown on those two tabs only,
  // where it helps plan the drinks (Ready and Done are about handing over)
  const toMake = $derived(batchSummary(staff.orders));
  // The oldest order still to be made, per tab: the tab's badge says when it has waited
  // long (amber / red + words), so she knows to switch before looking at the cards.
  function tabWait(tab: BoardTab) {
    if (tab !== 'new' && tab !== 'preparing') return null;
    const oldest = ordersForTab(staff.orders, tab, staff.today)[0];
    if (!oldest) return null;
    const level = ageLevel(oldest.paid_at, staff.now);
    return level === 'ok' ? null : { level, text: waitLabel(oldest.paid_at, staff.now) };
  }
  const showToMake = $derived(
    staff.tab === 'open' || staff.tab === 'new' || staff.tab === 'preparing'
  );
  // while a place is held the strip keeps its height, or the cards below would jump up
  let stripLock = $state(0);
  let stripEl = $state<HTMLElement | null>(null);
  const holding = $derived(Object.keys(staff.holds).length > 0);
  $effect.pre(() => {
    // runs before the DOM changes: the strip is still as she saw it
    const lock = holding;
    untrack(() => (stripLock = lock ? stripLock || (stripEl?.offsetHeight ?? 0) : 0));
  });
  const label: Record<
    BoardTab,
    | 'staff.col.open'
    | 'staff.col.new'
    | 'staff.col.preparing'
    | 'staff.col.ready'
    | 'staff.col.done'
  > = {
    open: 'staff.col.open',
    new: 'staff.col.new',
    preparing: 'staff.col.preparing',
    ready: 'staff.col.ready',
    done: 'staff.col.done'
  };
  const empty = {
    open: ['board.empty.open', 'board.empty.openSub'],
    new: ['board.empty.new', 'board.empty.newSub'],
    preparing: ['board.empty.preparing', 'board.empty.preparingSub'],
    ready: ['board.empty.ready', 'board.empty.readySub'],
    done: ['board.empty.done', 'board.empty.doneSub']
  } as const;

  // Sliding highlight under the active tab: one "thumb" behind the buttons glides to the
  // selected one (240 ms ease-out; instant at first paint and under reduced motion).
  let tabsEl = $state<HTMLElement | null>(null);
  let thumb = $state<{ x: number; w: number } | null>(null);
  let thumbReady = $state(false);
  function placeThumb() {
    const b = tabsEl?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (b) thumb = { x: b.offsetLeft, w: b.offsetWidth };
  }
  // measured in the next frame, never in the frame that shows the tap (an advance or a
  // tab switch paints first; the thumb follows a frame later)
  let thumbRaf = 0;
  function placeThumbSoon() {
    cancelAnimationFrame(thumbRaf);
    thumbRaf = requestAnimationFrame(placeThumb);
  }
  $effect(() => {
    void staff.tab;
    void staff.counts; // the count badges change the widths
    if (untrack(() => thumb)) placeThumbSoon();
    else placeThumb(); // first placement: before the first paint
  });
  $effect(() => {
    const el = tabsEl;
    if (!el) return;
    const ro = new ResizeObserver(placeThumbSoon);
    ro.observe(el);
    // glide only after the first placement has painted
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => (thumbReady = true)));
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(thumbRaf);
    };
  });

  // large text can push the last tabs out of the strip: fade its edge and say "more"
  let moreTabs = $state(false);
  function checkMore() {
    const el = tabsEl;
    if (el) moreTabs = el.scrollWidth - el.clientWidth - el.scrollLeft > 4;
  }
  $effect(() => {
    void staff.counts;
    const el = tabsEl;
    if (!el) return;
    const raf = requestAnimationFrame(checkMore);
    const ro = new ResizeObserver(checkMore);
    ro.observe(el);
    el.addEventListener('scroll', checkMore, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      el.removeEventListener('scroll', checkMore);
    };
  });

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
    return `${o.pickup_name ?? ''} · ${paid} · ${methodShort(o.payment_method)}`;
  }

  // "To make" strip: at most two rows, the rest behind "+N more" (a busy board must not
  // push the cards down). Chips that do not fit are hidden, not removed (the strip still
  // adds up everything). fitToMake() owns the chips' `hidden` flags.
  const TO_MAKE_ROWS = 2;
  let toMakeOpen = $state(false);
  let toMakeList = $state<HTMLElement | null>(null);
  let toMakeHidden = $state(0);

  function fitToMake() {
    const ul = toMakeList;
    if (!ul) return;
    const chips = [...ul.querySelectorAll<HTMLElement>('[data-testid="to-make-item"]')];
    const more = ul.querySelector<HTMLElement>('[data-more]')!;
    for (const c of chips) c.hidden = false;
    more.hidden = true;
    const tops = [...new Set(chips.map((c) => c.offsetTop))].sort((a, b) => a - b);
    const overflow = tops.length > TO_MAKE_ROWS;
    more.hidden = !overflow;
    if (!overflow || toMakeOpen) {
      toMakeHidden = 0;
      return;
    }
    const limit = tops[TO_MAKE_ROWS]!; // top of row 3
    let n = chips.findIndex((c) => c.offsetTop >= limit);
    for (const c of chips.slice(n)) c.hidden = true;
    // "+N more" (fixed width) must end row 2 too
    while (n > 1 && more.offsetTop >= limit) chips[--n]!.hidden = true;
    toMakeHidden = chips.length - n;
  }

  $effect(() => {
    const ul = toMakeList;
    void toMake; // re-measure when the items change
    void toMakeOpen;
    if (!ul) return;
    fitToMake();
    let w = ul.clientWidth;
    const ro = new ResizeObserver(() => {
      if (ul.clientWidth === w) return; // only a new width changes what fits
      w = ul.clientWidth;
      fitToMake();
    });
    ro.observe(ul);
    return () => ro.disconnect();
  });

  async function resume(e: MouseEvent) {
    if (resuming || !staff.acceptTap(e)) return;
    resuming = true;
    await staff.setOnlinePaused(false, { toast: true });
    resuming = false;
  }

  let handing = $state<BoardOrder | null>(null);
  let refunding = $state<BoardOrder | null>(null);
  let handHeight = 0;
  function confirmHandOver(e?: MouseEvent) {
    if (!handing || !staff.acceptTap(e)) return;
    const o = handing;
    handing = null;
    void staff.advance(o, handHeight);
  }

  function askPaid(o: BoardOrder, tapY: number) {
    payPlace = tapY > window.innerHeight / 2 ? 'top' : 'bottom';
    paying = o;
  }
  function confirmPaid(e?: MouseEvent) {
    if (!paying || !staff.acceptTap(e)) return;
    const o = paying;
    paying = null;
    void staff.markPaid(o);
  }

  async function confirmCancel(e?: MouseEvent) {
    if (!cancelling || cancelBusy || !staff.acceptTap(e)) return;
    cancelBusy = true;
    await staff.cancel(cancelling, e?.detail ? cancelHeight : 0);
    cancelBusy = false;
    cancelling = null;
  }
</script>

<StaffHeader title={t('staff.orders')} board>
  {#if staff.attention}
    <a class="paypill" data-testid="pay-alert" href={resolve('/staff/payments')}
      ><Icon name="alert" size={18} stroke={2.2} />{t('staff.pay.button', {
        n: staff.attention
      })}</a
    >
  {/if}
  {#if staff.shiftStarted}
    <span class="shiftpill shiftpill--on" data-testid="shift-on"
      ><span class="s-dot"></span>{t('shift.on')}</span
    >
  {:else}
    <!-- no shift = no sound: said on the button that fixes it, taking no extra row -->
    <button
      type="button"
      class="shiftpill shiftpill--off"
      data-testid="start-shift"
      onclick={(e) => {
        if (staff.acceptTap(e)) void staff.startShift();
      }}
      ><Icon name="alert" size={18} stroke={2.2} /><span data-testid="sound-off"
        >{t('staff.sound.pill')}</span
      ></button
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

{#if staff.menu?.onlinePaused}
  <div class="s-banner pausedbar" data-testid="paused-banner">
    <span class="pausedbar__ic" aria-hidden="true"><Icon name="pause" size={20} stroke={2} /></span>
    <span class="pausedbar__t"
      ><b>{t('board.pausedBanner')}</b><span>{t('board.pausedSub')}</span></span
    >
    <button type="button" class="s-btn pausedbar__on" disabled={resuming} onclick={resume}
      >{t('board.pausedTurnOn')}</button
    >
  </div>
{/if}

<div class="stabwrap">
  <div
    class="s-seg stabs"
    role="tablist"
    aria-label={t('board.tabs')}
    bind:this={tabsEl}
    data-thumb={thumb ? 'on' : 'off'}
  >
    {#if thumb}
      <span
        class="thumb"
        class:is-ready={thumbReady}
        aria-hidden="true"
        data-testid="tab-thumb"
        style:width="{thumb.w}px"
        style:transform="translateX({thumb.x}px)"
      ></span>
    {/if}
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
        {#if tab !== 'done'}{@const w = tabWait(tab)}<span
            class="n"
            data-testid="count-{tab}"
            data-level={w?.level}>{staff.counts[tab]}</span
          >{#if w}<span class="tabwait" data-level={w.level} data-testid="wait-{tab}">{w.text}</span
            >{/if}{/if}
      </button>
    {/each}
  </div>
  {#if moreTabs}<span class="stabmore" aria-hidden="true" data-testid="tabs-more">›</span>{/if}
</div>

<div class="ogrid" role="tabpanel" id="board-panel" aria-labelledby="tab-{staff.tab}">
  {#if !staff.loaded}
    <p class="sempty">{staff.loadError ? t('board.loadError') : t('app.loading')}</p>
  {:else}
    <!-- first full-width row of the grid: appearing with the cards, it moves nothing
         that was already on screen (no layout shift on load) -->
    {#if (toMake.length || stripLock) && showToMake}
      <section
        class="tomake"
        aria-labelledby="tomake-h"
        data-testid="to-make"
        bind:this={stripEl}
        style:min-height={stripLock ? `${stripLock}px` : undefined}
      >
        <h2 class="tomake__h" id="tomake-h">{t('board.toMake')}</h2>
        <ul class="tomake__list" bind:this={toMakeList} id="tomake-list">
          {#each toMake as l (l.key)}
            <li data-testid="to-make-item"><b>{l.qty}</b> {l.label}</li>
          {/each}
          <li class="tomake__morewrap" data-more hidden>
            <button
              type="button"
              class="tomake__more"
              aria-expanded={toMakeOpen}
              aria-controls="tomake-list"
              data-testid="to-make-more"
              onclick={() => (toMakeOpen = !toMakeOpen)}
              ><span class="tomake__chip"
                >{toMakeOpen
                  ? t('board.toMakeLess')
                  : t('board.toMakeMore', { n: toMakeHidden })}</span
              ></button
            >
          </li>
        </ul>
      </section>
    {/if}
    {#key staff.tab}
      {#each list as { order, held } (order.id)}
        <div
          class="cardslot"
          data-slot={order.id}
          animate:glide={{ duration: MOTION.enter }}
          in:cardIn={{ id: order.id }}
          out:cardOut={{ id: order.id }}
        >
          {#if held}
            <!-- the card's place: no button where the card's buttons were -->
            <div class="held" data-held={order.order_no} style:height="{held.height}px">
              <p>
                {held.to === 'cancelled'
                  ? t('staff.held.cancelled', { no: order.order_no })
                  : t('staff.held.moved', {
                      no: order.order_no,
                      status: t(`status.${held.to}`)
                    })}
              </p>
              {#if staff.recent[order.id]?.to === held.to}
                <button
                  type="button"
                  class="s-btn s-btn--ghost"
                  data-testid="held-undo"
                  onclick={(e) => {
                    if (staff.acceptTap(e)) void staff.undo(order, held.to);
                  }}>{t('board.undo')}</button
                >
              {/if}
            </div>
          {:else}
            <OrderCard
              {order}
              oncancel={(o, h) => {
                cancelHeight = h;
                cancelling = o;
              }}
              onmarkpaid={askPaid}
              onrefunditem={(o) => (refunding = o)}
              onhandover={(o, height) => {
                handing = o;
                handHeight = height;
              }}
            />
          {/if}
        </div>
      {:else}
        <div class="sempty">
          <b>{t(empty[staff.tab][0])}</b>{t(empty[staff.tab][1])}
        </div>
      {/each}
    {/key}
  {/if}
</div>

<CashOrderSheet open={cashOpen} onclose={() => (cashOpen = false)} />

<ShiftPrompt
  open={!staff.shiftStarted &&
    !staff.shiftPromptDismissed &&
    !cashOpen &&
    !cancelling &&
    !paying &&
    !handing &&
    !refunding}
  ondismiss={() => staff.dismissShiftPrompt()}
/>

<!-- sticks to the bottom of the scrolling area: above the toast strip, clear of header and tabs -->
{#if belowCount}
  <div class="belowwrap">
    <button type="button" class="belowcue" data-testid="new-below" onclick={showBelow}
      >{t('staff.below', { n: belowCount })}</button
    >
  </div>
{/if}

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
    {@const total = formatSen(cancelling.total_sen - (cancelling.refund_done_sen ?? 0))}
    <p data-testid="cancel-text">
      {cancelling.payment_method !== 'cash'
        ? t('cancel.online', { total })
        : cancelling.cash_pending
          ? t('cancel.cashPending')
          : t('cancel.cash', { total })}
    </p>
    {#if cancelling.payment_method !== 'cash'}
      <p class="confirm__sub">{t('cancel.onlineSub', { name: cancelling.pickup_name ?? '' })}</p>
    {/if}
    {#if !cancelling.cash_pending}
      <p class="confirm__sub">{t('staff.cancel.record')}</p>
    {/if}
  {/if}
</ConfirmDialog>

{#if refunding}<RefundItemDialog order={refunding} onclose={() => (refunding = null)} />{/if}

<ConfirmDialog
  open={!!handing}
  title={t('staff.unpaid.title', { no: handing?.order_no ?? '' })}
  confirmLabel={t('staff.unpaid.yes')}
  cancelLabel={t('staff.unpaid.no')}
  onconfirm={confirmHandOver}
  oncancel={(e) => {
    staff.acceptTap(e);
    handing = null;
  }}
>
  <p data-testid="unpaid-text">
    {t('staff.unpaid.body', { price: formatSen(handing?.total_sen ?? 0) })}
  </p>
</ConfirmDialog>

<ConfirmDialog
  open={!!paying}
  place={payPlace}
  primaryConfirm
  title={t('staff.paid.title', { no: paying?.order_no ?? '' })}
  confirmLabel={t('staff.paid.yes', { price: formatSen(paying?.total_sen ?? 0) })}
  cancelLabel={t('staff.paid.no')}
  onconfirm={confirmPaid}
  oncancel={(e) => {
    staff.acceptTap(e);
    paying = null;
  }}
>
  <p>{t('staff.paid.body', { price: formatSen(paying?.total_sen ?? 0) })}</p>
</ConfirmDialog>

<style>
  .held {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: flex-start;
    gap: 14px;
    padding: 20px 16px;
    border: 2px dashed var(--control);
    border-radius: 24px;
    text-align: center;
    font-size: 1.125rem;
    font-weight: 600;
    overflow: hidden;
  }
  .paypill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 48px;
    padding: 0 18px;
    border-radius: var(--pill);
    background: var(--accent);
    color: #fff;
    font-weight: 700;
    text-decoration: none;
    white-space: nowrap;
  }
  .belowwrap {
    position: sticky;
    bottom: calc(12px + var(--safe-b));
    z-index: 9;
    height: 0;
  }
  .belowcue {
    position: absolute;
    bottom: 0;
    left: 50%;
    transform: translateX(-50%);
    min-height: 48px;
    padding: 0 22px;
    border-radius: var(--pill);
    background: var(--ink);
    color: var(--surface);
    font-weight: 700;
    white-space: nowrap;
    box-shadow: var(--shadow-btn);
  }
  .shiftpill {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-height: 48px;
    padding: 0 18px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    background: transparent;
    font-size: 0.875rem;
    color: var(--ink2);
    white-space: nowrap;
  }
  .shiftpill--off {
    border: 2px solid var(--accent);
    background: var(--caramel);
    color: var(--accent);
    font-size: 1rem;
    font-weight: 700;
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
  .stabwrap {
    position: relative;
    width: fit-content;
    max-width: 100%;
    margin-top: 10px;
  }
  .stabs {
    position: relative;
  }
  .stabmore {
    position: absolute;
    z-index: 2;
    top: 0;
    bottom: 0;
    right: 0;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    width: 56px;
    padding-right: 10px;
    border-radius: 0 var(--pill) var(--pill) 0;
    background: linear-gradient(90deg, transparent, var(--oat) 70%);
    color: var(--ink);
    font-size: 1.5rem;
    font-weight: 700;
    pointer-events: none;
  }
  .stabs > :global(button) {
    position: relative;
    z-index: 1;
  }
  /* the thumb is the selected background once it is placed */
  .stabs[data-thumb='on'] > :global(button[aria-selected='true']) {
    background: transparent;
    box-shadow: none;
  }
  .thumb {
    position: absolute;
    top: 4px;
    bottom: 4px;
    left: 0;
    border-radius: var(--pill);
    background: var(--surface);
    box-shadow: var(--shadow-seg);
  }
  .thumb.is-ready {
    transition:
      transform 240ms ease-out,
      width 240ms ease-out;
  }
  .tabwait {
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .tabwait[data-level='warn'] {
    color: var(--amber);
  }
  .tabwait[data-level='late'] {
    color: var(--accent);
  }
  /* narrow (portrait) iPad: five tabs need the room, so the words go to screen readers
     only and the count itself turns amber / red */
  @media (max-width: 900px) {
    .tabwait {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  .stabs .n[data-level] {
    display: inline-grid;
    place-items: center;
    min-width: 24px;
    height: 24px;
    padding: 0 7px;
    border-radius: var(--pill);
  }
  .stabs .n[data-level='warn'] {
    background: var(--caramel);
    color: var(--ink);
  }
  .stabs .n[data-level='late'] {
    background: var(--accent);
    color: #fff;
  }
  .stabs .n {
    font-size: 0.875rem;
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
    font-size: 0.8125rem;
  }
  .tomake {
    grid-column: 1 / -1;
    display: flex;
    align-items: baseline;
    gap: 16px;
  }
  .tomake__h {
    flex: none;
    font-size: 0.8125rem;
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
    font-size: 0.9375rem;
    line-height: 1.45;
  }
  .tomake__list b {
    font-weight: 700;
  }
  .tomake__list li[hidden] {
    display: none;
  }
  .tomake__list .tomake__morewrap {
    padding: 0;
    background: none;
  }
  /* a 48 px tall button (touch target) that takes a chip's 30 px in the row; fixed
     width so "+9 more" and "+12 more" take the same room in row 2 */
  .tomake__more {
    display: flex;
    align-items: center;
    min-height: 48px;
    margin: -9px 0;
    padding: 0;
    background: none;
    color: var(--ink);
  }
  .tomake__chip {
    min-width: 6.5em;
    padding: 2px 12px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    background: var(--surface);
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.45;
    text-align: center;
    white-space: nowrap;
  }
  .tomake__more:active .tomake__chip {
    background: var(--oat);
  }
  .pausedbar {
    margin-top: 20px;
    gap: 14px;
    padding: 10px 10px 10px 18px;
    background: var(--caramel);
  }
  .pausedbar__ic {
    width: 40px;
    height: 40px;
    flex: none;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--surface);
    color: var(--stroke);
  }
  .pausedbar__t {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 10px;
  }
  .pausedbar__t b {
    font-weight: 600;
  }
  .pausedbar__t span {
    font-size: 0.875rem;
    color: var(--ink3);
  }
  .pausedbar__on {
    flex: none;
    min-height: 48px;
    padding: 0 26px;
  }
  .ogrid {
    margin-top: 18px;
    display: grid;
    /* 3 columns on a landscape iPad (1024), 2 in portrait */
    grid-template-columns: repeat(auto-fill, minmax(240px, 1fr));
    align-items: start;
    gap: 24px;
  }
  .cardslot {
    min-width: 0;
  }
  .sempty {
    grid-column: 1 / -1;
    padding: 120px 24px;
    text-align: center;
    color: var(--ink2);
    font-size: 1rem;
  }
  .sempty b {
    display: block;
    margin-bottom: 4px;
    font-family: var(--font-head);
    font-size: 1.375rem;
    font-weight: 500;
    color: var(--ink);
  }
  @media (max-width: 900px) {
    .ogrid {
      gap: 16px;
    }
  }
  /* a very short window (200% text): it would cover the tabs, which show the count */
  @media (max-height: 480px) {
    .belowwrap {
      display: none;
    }
  }
</style>
