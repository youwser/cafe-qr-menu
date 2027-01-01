<script lang="ts" module>
  import type { CartLine as DraftLine } from '#lib/cart/cart.ts';
  import { loadTicket, type CashRequest } from '../ticket.ts';
  // The ticket being built. Kept at module level, so closing the sheet (Back, Esc, a
  // swipe) or visiting another staff page never loses a half-built order: it stays
  // until the order is placed or the owner taps "Clear". A refresh keeps it too (ticket.ts).
  const saved = loadTicket();
  const draft = $state<{ lines: DraftLine[]; name: string; note: string; cashReceived: boolean }>({
    lines: saved?.lines ?? [],
    name: saved?.name ?? '',
    note: saved?.note ?? '',
    cashReceived: saved?.cashReceived ?? true
  });
  // the request id of the last attempt (see requestFor)
  let request: CashRequest | null = saved?.request ?? null;
</script>

<script lang="ts">
  // "New cash order": the owner enters a walk-up order at the window.
  // Left: search + categories + item tiles (tap = add; drinks open the option panel
  // under the tiles). Right: the ticket with running total, name, note, "Cash received".
  // A modal <dialog> laid over the board; on wide screens it leaves the nav rail visible.
  // Sends item ids + options + qty + notes only; the server prices the order.
  // Swipe down from the grab handle or a header closes it (never from the tiles or the
  // ticket lines, which hold work); Back stays. Closing keeps the draft (see above) and
  // leaves a short fade (190 ms) that takes no taps.
  import { addLine, changeQty, itemCount, type CartLine } from '#lib/cart/cart.ts';
  import { t, tn, tOr } from '#lib/i18n/index.svelte.ts';
  import { formatSen, LIMITS } from '#lib/shared.ts';
  import { charLimitUnits, clampInput } from '#lib/customer/textlimit.ts';
  import { optionSummary } from '../format.ts';
  import { errorMessage, staff } from '../store.svelte.ts';
  import { hasChoices, quoteTicket, requestFor, saveTicket, toWireLines } from '../ticket.ts';
  import { StaffError, type StaffMenuItem } from '../types.ts';
  import { ghostExit } from '#lib/motion.ts';
  import { swipeToClose } from '#lib/swipe.ts';
  import Icon from './Icon.svelte';
  import NoteCount from './NoteCount.svelte';
  import OptionPanel from './OptionPanel.svelte';

  let { open, onclose }: { open: boolean; onclose: () => void } = $props();

  let dlg = $state<HTMLDialogElement | null>(null);
  let query = $state('');
  let category = $state<string>('all');
  let picking = $state<StaffMenuItem | null>(null);
  let busy = $state(false);
  let error = $state('');

  const menu = $derived(staff.menu);
  const catalog = $derived(staff.catalog);
  const cats = $derived(
    (menu?.categories ?? []).filter(
      (c) => c.active && menu?.items.some((i) => i.category_id === c.id && i.active)
    )
  );
  const visible = $derived.by(() => {
    const q = query.trim().toLowerCase();
    return (menu?.items ?? []).filter((i) => {
      if (!i.active || !catalog?.activeCategoryIds.has(i.category_id)) return false;
      if (q) return `${i.name} ${i.description}`.toLowerCase().includes(q);
      return category === 'all' || i.category_id === category;
    });
  });
  const quote = $derived(catalog ? quoteTicket(draft.lines, catalog) : null);
  const byId = $derived(new Map((menu?.items ?? []).map((i) => [i.id, i])));
  const qtyOf = (id: string) => draft.lines.reduce((n, l) => n + (l.item_id === id ? l.qty : 0), 0);
  const canCreate = $derived(draft.lines.length > 0 && !busy && !quote?.error);
  const hasDraft = $derived(
    draft.lines.length > 0 || draft.name !== '' || draft.note !== '' || !draft.cashReceived
  );

  $effect(() => {
    if (!dlg) return;
    if (open && !dlg.open) {
      resetView();
      dlg.showModal();
    } else if (!open && dlg.open) {
      ghostExit(dlg, { y: 32 });
      dlg.close();
    }
  });

  const save = () => saveTicket({ ...$state.snapshot(draft), request });
  $effect(save);

  function clearDraft() {
    draft.lines = [];
    draft.name = '';
    draft.note = '';
    draft.cashReceived = true;
    request = null;
    error = '';
  }

  /** Opening shows the whole menu again; the ticket (draft) is kept. */
  function resetView() {
    query = '';
    category = 'all';
    picking = null;
    error = '';
    busy = false;
  }

  function push(line: CartLine) {
    const r = addLine(draft.lines, line);
    if (r.ok) {
      draft.lines = r.cart;
      error = '';
    } else error = t('cash.limit');
  }

  function tap(item: StaffMenuItem) {
    if (item.sold_out) return;
    if (hasChoices(item)) picking = item;
    else push({ item_id: item.id, qty: 1, options: {}, note: null });
  }

  function close(e?: MouseEvent) {
    staff.acceptTap(e); // a second tap must not hit the board under the closed sheet
    onclose();
  }

  async function create(e?: MouseEvent) {
    if (!canCreate || !staff.acceptTap(e)) return;
    busy = true;
    error = '';
    try {
      const ticket = {
        lines: toWireLines(draft.lines),
        pickupName: draft.name.trim() || null,
        note: draft.note.trim() || null
      };
      request = requestFor(request, ticket);
      save(); // before sending: see ticket.ts
      await staff.createCashOrder({
        ...ticket,
        cashReceived: draft.cashReceived,
        requestId: request.id
      });
      clearDraft();
      save();
      onclose();
    } catch (e) {
      const err = e instanceof StaffError ? e : new StaffError('unknown');
      if (err.code === 'auth') onclose();
      error = errorMessage(err, staff.menu);
    } finally {
      busy = false;
    }
  }
</script>

<dialog
  bind:this={dlg}
  class="cash"
  aria-labelledby="cash-title"
  data-testid="cash-sheet"
  oncancel={(e) => {
    e.preventDefault();
    if (picking) picking = null;
    else onclose();
  }}
  use:swipeToClose={{ onclose: () => onclose(), handle: '[data-swipe-handle]' }}
>
  <span class="grab" aria-hidden="true" data-testid="cash-grab" data-swipe-handle></span>
  <!-- Rendered once the menu is loaded and kept mounted while closed, so opening the
       sheet only shows it (building ~40 tiles on every open was slow on older iPads). -->
  {#if menu && catalog}
    <section class="pick" aria-labelledby="cash-title">
      <header class="pick__head" data-swipe-handle>
        <button
          type="button"
          class="s-iconbtn pick__back"
          aria-label={t('cash.back')}
          onclick={close}><Icon name="back" size={20} stroke={1.8} /></button
        >
        <h2 id="cash-title" class="s-h1">{t('cash.title')}</h2>
      </header>
      {#if menu.onlinePaused}<p class="pick__paused">
          <Icon name="pause" size={18} stroke={2} />{t('cash.pausedNote')}
        </p>{/if}

      <label class="search">
        <span class="sr-only">{t('cash.search')}</span>
        <Icon name="search" size={18} stroke={1.7} />
        <input
          type="search"
          placeholder={t('cash.search')}
          autocomplete="off"
          enterkeyhint="search"
          bind:value={query}
          data-testid="cash-search"
        />
      </label>
      {#if !query.trim()}
        <div class="s-seg chips" role="group" aria-label={t('menu.title')}>
          <button type="button" aria-pressed={category === 'all'} onclick={() => (category = 'all')}
            >{t('cash.all')}</button
          >
          {#each cats as c (c.id)}
            <button type="button" aria-pressed={category === c.id} onclick={() => (category = c.id)}
              >{tOr(`cat.${c.id}`, c.name)}</button
            >
          {/each}
        </div>
      {/if}
      <div class="tiles">
        {#each visible as item (item.id)}
          {@const n = qtyOf(item.id)}
          <button
            type="button"
            class="tile"
            class:is-out={item.sold_out}
            class:is-picking={picking?.id === item.id}
            disabled={item.sold_out}
            data-testid="cash-item"
            data-item-id={item.id}
            onclick={() => tap(item)}
          >
            <!-- Name = what the tile shows (WCAG 2.5.3, voice control: "tap Latte"),
                 with "Add" for screen readers. -->
            {#if !item.sold_out}<span class="sr-only">{t('cash.addPrefix')}</span>{/if}
            <span class="tile__name">{item.name}</span>
            {#if item.sold_out}<span class="soldtag">{t('menu.soldOut')}</span>
            {:else}<span class="tile__price">{formatSen(item.price_sen)}</span>{/if}
            {#if n}<span class="tile__n" aria-hidden="true">{n}</span>{/if}
          </button>
        {:else}
          <p class="tiles__none">{t('cash.noResults', { q: query.trim() })}</p>
        {/each}
      </div>
      {#if picking}
        {#key picking.id}
          <OptionPanel
            item={picking}
            {catalog}
            options={menu.options}
            oncancel={() => (picking = null)}
            onadd={(l) => {
              push(l);
              picking = null;
            }}
          />
        {/key}
      {/if}
    </section>

    <aside class="ticket" aria-labelledby="ticket-title">
      <div class="ticket__head" data-swipe-handle>
        <h3 id="ticket-title">{t('cash.ticket')}</h3>
        {#if draft.lines.length}<span class="s-muted"
            >{tn('board.items', itemCount(draft.lines))}</span
          >{/if}
        {#if hasDraft}
          <button type="button" class="ticket__clear" data-testid="cash-clear" onclick={clearDraft}
            >{t('cash.clear')}</button
          >
        {/if}
      </div>
      <ul class="tlines" data-testid="ticket-lines">
        {#each draft.lines as l, i (i)}
          {@const item = byId.get(l.item_id)}
          {@const sub = optionSummary(l.options, { icedOnly: item?.iced_only })}
          {@const price = formatSen(quote?.lineTotals[i] ?? 0)}
          <li class="tline" class:is-out={item?.sold_out}>
            <span class="tline__q">{l.qty}×</span>
            <div class="tline__t">
              <b>{item?.name ?? l.item_id}</b>
              <small>{sub ? `${sub} · ${price}` : price}</small>
              {#if l.note}<small><i>“{l.note}”</i></small>{/if}
              {#if item?.sold_out}<small class="s-err">{t('menu.soldOut')}</small>{/if}
            </div>
            <div class="tline__step" role="group" aria-label="{t('opt.qty')}: {item?.name}">
              <button
                type="button"
                aria-label={l.qty === 1
                  ? t('cash.remove', { name: item?.name ?? '' })
                  : t('cash.less', { name: item?.name ?? '' })}
                onclick={() => (draft.lines = changeQty(draft.lines, i, -1))}
                ><Icon name={l.qty === 1 ? 'close' : 'minus'} size={16} stroke={1.8} /></button
              >
              <button
                type="button"
                aria-label={t('cash.more', { name: item?.name ?? '' })}
                disabled={l.qty >= LIMITS.maxQty}
                onclick={() => (draft.lines = changeQty(draft.lines, i, 1))}
                ><Icon name="plus" size={16} stroke={1.8} /></button
              >
            </div>
          </li>
        {:else}
          <li class="tempty">{t('cash.empty')}</li>
        {/each}
      </ul>

      <label class="tfield"
        ><span class="s-eyebrow">{t('cash.name')}</span><input
          class="s-input"
          type="text"
          maxlength={LIMITS.maxPickupName}
          autocomplete="off"
          placeholder={t('cash.walkIn')}
          bind:value={draft.name}
          data-testid="cash-name"
        /></label
      >
      <label class="tfield tfield--note"
        ><span class="s-eyebrow">{t('cash.note')}</span><input
          class="s-input"
          type="text"
          maxlength={charLimitUnits(LIMITS.maxNote)}
          oninput={(e) => (draft.note = clampInput(e.currentTarget, LIMITS.maxNote))}
          autocomplete="off"
          placeholder={t('cash.optional')}
          bind:value={draft.note}
          data-testid="cash-note"
        /></label
      >
      <NoteCount value={draft.note} />
      <label class="check">
        <input type="checkbox" bind:checked={draft.cashReceived} data-testid="cash-received" />
        <span><b>{t('cash.received')}</b><span>{t('cash.receivedHint')}</span></span>
      </label>

      <div class="tfoot">
        <div class="ttotal">
          <span>{t('cash.total')}</span>
          <b data-testid="cash-total">{formatSen(quote?.totalSen ?? 0)}</b>
        </div>
        {#if quote?.error}
          <p class="s-err tmsg" role="alert">
            {errorMessage(new StaffError(quote.error.code, quote.error.detail), staff.menu)}
          </p>
        {/if}
        {#if error}<p class="s-err tmsg" role="alert" data-testid="cash-error">{error}</p>{/if}
        <button
          type="button"
          class="s-btn s-btn--block"
          disabled={!canCreate}
          data-testid="cash-create"
          onclick={(e) => create(e)}>{busy ? t('cash.creating') : t('cash.create')}</button
        >
      </div>
    </aside>
  {/if}
</dialog>

<style>
  /* Covers the board; on wide screens the nav rail stays visible (inert) at the left. */
  .cash {
    position: fixed;
    inset: 0;
    width: 100%;
    max-width: none;
    height: 100%;
    max-height: none;
    margin: 0;
    padding: 0;
    border: 0;
    background: var(--bg);
    color: var(--ink);
    overflow: hidden;
  }
  /* Laid out even while closed (hidden, not interactive, not in the accessibility tree):
     opening then only shows it, instead of laying out ~40 tiles on the tap (ST-2,
     tap response <= 100 ms at 4x CPU). */
  .cash,
  .cash[open] {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 380px;
  }
  .cash:not([open]) {
    visibility: hidden;
    pointer-events: none;
  }
  .cash::backdrop {
    background: transparent;
  }
  /* swipe-down affordance; Back stays the button to close */
  .grab {
    position: absolute;
    top: 8px;
    left: 50%;
    z-index: 1;
    width: 44px;
    height: 5px;
    margin-left: -22px;
    border-radius: var(--pill);
    background: rgba(58, 46, 38, 0.18);
  }
  /* a finger-sized hit area around the thin bar */
  .grab::before {
    content: '';
    position: absolute;
    inset: -16px -24px -20px;
  }
  @media (min-width: 1000px) {
    .cash {
      left: var(--rail);
      width: calc(100% - var(--rail));
    }
  }
  .pick {
    min-height: 0;
    min-width: 0;
    display: flex;
    flex-direction: column;
    padding: 28px 32px 24px;
    overflow: hidden;
  }
  .pick__head {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    flex: none;
  }
  .pick__back {
    margin-left: -10px;
  }
  .pick__paused {
    margin-top: 12px;
    align-self: flex-start;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 18px;
    border-radius: var(--pill);
    background: var(--caramel);
    color: var(--ink);
    font-size: 0.875rem;
    font-weight: 500;
  }
  .search {
    margin-top: 22px;
    flex: none;
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 0 20px;
    border-radius: var(--pill);
    background: var(--surface);
    box-shadow: var(--shadow-soft);
    color: var(--ink2);
  }
  .search:focus-within {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .search input {
    flex: 1;
    min-width: 0;
    min-height: 50px;
    border: 0;
    background: transparent;
    font-size: 1rem;
    color: var(--ink);
    outline: none;
  }
  .search input::placeholder {
    color: var(--ink2);
  }
  .chips {
    margin-top: 20px;
    flex: none;
    align-self: flex-start;
  }
  .chips > button {
    padding: 0 22px;
  }
  .tiles {
    flex: 1;
    min-height: 120px;
    margin: 8px -12px 0;
    padding: 14px 12px 20px;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
    align-content: start;
    gap: 14px;
  }
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    justify-content: center;
    gap: 4px;
    min-height: 88px;
    padding: 12px 20px;
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow-soft);
    text-align: left;
    transition:
      transform 0.12s ease,
      box-shadow 0.18s ease;
  }
  .tile:active:not(:disabled) {
    transform: scale(0.98);
  }
  .tile.is-picking {
    box-shadow:
      0 0 0 2px var(--ink),
      0 8px 28px rgba(58, 46, 38, 0.08);
    animation: pop 0.4s cubic-bezier(0.3, 1.6, 0.5, 1) both;
  }
  .tile.is-picking .tile__name {
    font-weight: 600;
  }
  .tile__name {
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.3;
    padding-right: 22px; /* room for the quantity badge */
  }
  .tile__price {
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .tile.is-out {
    background: transparent;
    box-shadow: none;
    border: 1px dashed var(--control);
    color: var(--ink2);
    cursor: not-allowed;
  }
  .soldtag {
    margin-top: 2px;
    padding: 2px 10px;
    border-radius: var(--pill);
    background: var(--line);
    color: var(--ink3);
    font-size: 0.8125rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }
  .tile__n {
    position: absolute;
    top: 10px;
    right: 10px;
    min-width: 24px;
    height: 24px;
    padding: 0 7px;
    border-radius: var(--pill);
    background: var(--ink);
    color: var(--surface);
    font-size: 0.8125rem;
    font-weight: 600;
    display: grid;
    place-items: center;
  }
  .tiles__none {
    grid-column: 1 / -1;
    padding: 24px 0;
    color: var(--ink2);
  }
  .pick :global(.optp) {
    flex: none;
    max-height: 62%;
    margin-top: 4px;
  }

  .ticket {
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 32px 28px 28px;
    background: var(--surface);
    border-left: 1px solid var(--line);
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .ticket__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }
  .ticket__head h3 {
    flex: 1;
    font-family: var(--font-head);
    font-size: 1.5rem;
    font-weight: 500;
  }
  .ticket__head span {
    font-size: 0.8125rem;
  }
  .ticket__clear {
    min-height: 44px;
    min-width: 44px;
    margin: -10px -12px -10px 0;
    padding: 0 12px;
    border-radius: var(--pill);
    color: var(--ink2);
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .ticket__clear:active {
    background: var(--oat);
  }
  .tlines {
    margin-top: 14px;
  }
  .tline {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 8px 0;
    border-bottom: 1px solid var(--line-soft);
  }
  .tline__q {
    min-width: 26px;
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .tline__t {
    flex: 1;
    min-width: 0;
    line-height: 1.35;
  }
  .tline__t b {
    display: block;
    font-size: 0.9375rem;
    font-weight: 500;
  }
  .tline__t small {
    display: block;
    margin-top: 2px;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .tline__t small.s-err {
    color: var(--accent);
  }
  .tline__step {
    display: flex;
    margin-right: -12px;
    flex: none;
  }
  .tline__step button {
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: var(--ink2);
  }
  .tline__step button:active {
    background: var(--oat);
  }
  .tline__step button:disabled {
    color: var(--disabled);
    cursor: not-allowed;
  }
  .tempty {
    padding: 16px 0;
    color: var(--ink2);
    font-size: 0.9375rem;
    border-bottom: 1px solid var(--line-soft);
  }
  .tfield {
    display: block;
    margin-top: 24px;
  }
  .tfield--note {
    margin-top: 18px;
  }
  .tfield .s-input {
    margin-top: 8px;
  }
  .check {
    margin-top: 20px;
    display: flex;
    align-items: flex-start;
    gap: 14px;
    padding: 14px 16px;
    border-radius: 18px;
    background: var(--bg);
    font-size: 0.9375rem;
    line-height: 1.45;
    cursor: pointer;
  }
  .check input {
    width: 24px;
    height: 24px;
    margin: 0;
    flex: none;
    accent-color: var(--ink);
  }
  .check b {
    display: block;
    font-weight: 600;
  }
  .check b + span {
    display: block;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  .tfoot {
    margin-top: auto;
    padding-top: 20px;
  }
  .ttotal {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding-bottom: 14px;
  }
  .ttotal span {
    font-size: 0.9375rem;
    color: var(--ink2);
  }
  .ttotal b {
    font-family: var(--font-head);
    font-size: 1.75rem;
    font-weight: 500;
  }
  .tmsg {
    margin-bottom: 12px;
    font-size: 0.875rem;
  }
  @keyframes pop {
    0% {
      transform: scale(0.96);
    }
    60% {
      transform: scale(1.02);
    }
    100% {
      transform: scale(1);
    }
  }
  @media (max-width: 1099px) {
    .cash,
    .cash[open] {
      grid-template-columns: minmax(0, 1fr) 340px;
    }
    .ticket {
      padding: 28px 22px 22px;
    }
  }
  @media (max-width: 999px) {
    .cash,
    .cash[open] {
      grid-template-columns: minmax(0, 1fr) 340px;
    }
    .pick {
      padding: 24px 24px 20px;
    }
    .ticket {
      padding: 28px 22px 22px;
    }
  }
  @media (max-width: 700px) {
    .cash,
    .cash[open] {
      display: block;
      overflow-y: auto;
    }
    .pick {
      overflow: visible;
    }
    .tiles {
      flex: none;
      overflow: visible;
    }
    .pick :global(.optp) {
      max-height: none;
    }
    .ticket {
      border-left: 0;
      border-top: 1px solid var(--line);
      overflow: visible;
    }
    /* phone (the backup when the iPad is dead): always in reach, below no list */
    .ticket {
      padding-bottom: 104px;
    }
    .ticket [data-testid='cash-create'] {
      position: fixed;
      z-index: 3;
      left: 16px;
      right: 16px;
      bottom: calc(16px + env(safe-area-inset-bottom));
      width: auto;
    }
  }
</style>
