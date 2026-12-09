<script lang="ts">
  // "New cash order": the owner enters a walk-up order at the window.
  // Left: search + categories + item tiles (tap = add; drinks open the option panel).
  // Right: the ticket with running total, name, note and "Cash received".
  // Sends item ids + options + qty + notes only; the server prices the order.
  import { addLine, changeQty, itemCount, type CartLine } from '#lib/cart/cart.ts';
  import { t, tOr } from '#lib/i18n/index.svelte.ts';
  import { formatSen, LIMITS } from '#lib/shared.ts';
  import { optionSummary } from '../format.ts';
  import { errorMessage, staff } from '../store.svelte.ts';
  import { hasChoices, quoteTicket, toWireLines } from '../ticket.ts';
  import { StaffError, type StaffMenuItem } from '../types.ts';
  import Icon from './Icon.svelte';
  import OptionPanel from './OptionPanel.svelte';

  let { open, onclose }: { open: boolean; onclose: () => void } = $props();

  let dlg = $state<HTMLDialogElement | null>(null);
  let lines = $state<CartLine[]>([]);
  let name = $state('');
  let note = $state('');
  let cashReceived = $state(true);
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
  const quote = $derived(catalog ? quoteTicket(lines, catalog) : null);
  const byId = $derived(new Map((menu?.items ?? []).map((i) => [i.id, i])));
  const qtyOf = (id: string) => lines.reduce((n, l) => n + (l.item_id === id ? l.qty : 0), 0);
  const canCreate = $derived(lines.length > 0 && !busy && !quote?.error);

  $effect(() => {
    if (!dlg) return;
    if (open && !dlg.open) {
      reset();
      dlg.showModal();
    } else if (!open && dlg.open) dlg.close();
  });

  function reset() {
    lines = [];
    name = '';
    note = '';
    cashReceived = true;
    query = '';
    category = 'all';
    picking = null;
    error = '';
    busy = false;
  }

  function push(line: CartLine) {
    const r = addLine(lines, line);
    if (r.ok) {
      lines = r.cart;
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
      await staff.createCashOrder({
        lines: toWireLines(lines),
        pickupName: name.trim() || null,
        note: note.trim() || null,
        cashReceived
      });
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
>
  <!-- Rendered once the menu is loaded and kept mounted while closed, so opening the
       sheet only shows it (building ~40 tiles on every open was slow on older iPads). -->
  {#if menu && catalog}
    <header class="cash__head">
      <h2 id="cash-title">{t('cash.title')}</h2>
      {#if menu.onlinePaused}<p class="cash__paused">{t('cash.pausedNote')}</p>{/if}
      <button type="button" class="iconbtn" aria-label={t('cash.close')} onclick={close}
        ><Icon name="close" size={20} /></button
      >
    </header>

    <div class="cash__body">
      <section class="pick" aria-label={t('staff.menu')}>
        {#if picking}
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
        {:else}
          <label class="search">
            <span class="sr-only">{t('cash.search')}</span>
            <Icon name="search" size={20} />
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
            <div class="chips" role="group" aria-label={t('menu.title')}>
              <button
                type="button"
                aria-pressed={category === 'all'}
                onclick={() => (category = 'all')}>{t('cash.all')}</button
              >
              {#each cats as c (c.id)}
                <button
                  type="button"
                  aria-pressed={category === c.id}
                  onclick={() => (category = c.id)}>{tOr(`cat.${c.id}`, c.name)}</button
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
                disabled={item.sold_out}
                aria-label={item.sold_out
                  ? `${item.name}: ${t('menu.soldOut')}`
                  : t('cash.addItem', { name: item.name })}
                data-testid="cash-item"
                data-item-id={item.id}
                onclick={() => tap(item)}
              >
                <span class="tile__name">{item.name}</span>
                <span class="tile__row">
                  <span class="price">{formatSen(item.price_sen)}</span>
                  {#if item.sold_out}<span class="soldtag">{t('menu.soldOut')}</span>
                  {:else if hasChoices(item)}<span class="tile__opt">{t('cash.options')}</span>{/if}
                </span>
                {#if n}<span class="tile__n" aria-hidden="true">{n}</span>{/if}
              </button>
            {:else}
              <p class="note">{t('cash.noResults', { q: query.trim() })}</p>
            {/each}
          </div>
        {/if}
      </section>

      <section class="ticket" aria-labelledby="ticket-title">
        <h3 class="label" id="ticket-title">{t('cash.ticket')} · {itemCount(lines)}</h3>
        <ul class="tlines" data-testid="ticket-lines">
          {#each lines as l, i (i)}
            {@const item = byId.get(l.item_id)}
            {@const sub = optionSummary(l.options, { icedOnly: item?.iced_only })}
            <li class="tline" class:is-out={item?.sold_out}>
              <div class="tline__t">
                <b>{item?.name ?? l.item_id}</b>
                {#if sub}<small>{sub}</small>{/if}
                {#if l.note}<small><i>“{l.note}”</i></small>{/if}
                {#if item?.sold_out}<small class="err">{t('menu.soldOut')}</small>{/if}
              </div>
              <div class="tline__r">
                <span class="price">{formatSen(quote?.lineTotals[i] ?? 0)}</span>
                <div class="stepper" role="group" aria-label="{t('opt.qty')}: {item?.name}">
                  <button
                    type="button"
                    aria-label={l.qty === 1
                      ? t('cash.remove', { name: item?.name ?? '' })
                      : t('cash.less', { name: item?.name ?? '' })}
                    onclick={() => (lines = changeQty(lines, i, -1))}
                    ><Icon name={l.qty === 1 ? 'close' : 'minus'} size={18} /></button
                  >
                  <output>{l.qty}</output>
                  <button
                    type="button"
                    aria-label={t('cash.more', { name: item?.name ?? '' })}
                    disabled={l.qty >= LIMITS.maxQty}
                    onclick={() => (lines = changeQty(lines, i, 1))}
                    ><Icon name="plus" size={18} /></button
                  >
                </div>
              </div>
            </li>
          {:else}
            <li class="note tempty">{t('cash.empty')}</li>
          {/each}
        </ul>

        <div class="tform">
          <label class="field"
            ><span>{t('cash.name')}</span><input
              type="text"
              maxlength={LIMITS.maxPickupName}
              autocomplete="off"
              placeholder={t('cash.walkIn')}
              bind:value={name}
              data-testid="cash-name"
            /></label
          >
          <label class="field"
            ><span>{t('cash.note')}</span><input
              type="text"
              maxlength={LIMITS.maxNote}
              autocomplete="off"
              bind:value={note}
              data-testid="cash-note"
            /></label
          >
          <label class="check">
            <input type="checkbox" bind:checked={cashReceived} data-testid="cash-received" />
            <span>{t('cash.received')}</span>
          </label>
          {#if !cashReceived}<p class="note hint">{t('cash.receivedHint')}</p>{/if}
        </div>

        <div class="tfoot">
          <div class="ttotal">
            <span>{t('cash.total')}</span>
            <b data-testid="cash-total">{formatSen(quote?.totalSen ?? 0)}</b>
          </div>
          {#if quote?.error}
            <p class="err" role="alert">
              {errorMessage(new StaffError(quote.error.code, quote.error.detail), staff.menu)}
            </p>
          {/if}
          {#if error}<p class="err" role="alert" data-testid="cash-error">{error}</p>{/if}
          <button
            type="button"
            class="btn btn--primary tcreate"
            disabled={!canCreate}
            data-testid="cash-create"
            onclick={(e) => create(e)}
            >{busy
              ? t('cash.creating')
              : t('cash.create', { price: formatSen(quote?.totalSen ?? 0) })}</button
          >
          <p class="note tprice">{t('cash.priceNote')}</p>
        </div>
      </section>
    </div>
  {/if}
</dialog>

<style>
  .cash {
    margin: auto;
    width: calc(100% - 32px);
    max-width: 1200px;
    height: calc(100% - 32px);
    max-height: none;
    border: 1px solid var(--line);
    border-radius: var(--r);
    padding: 0;
    background: var(--bg);
    color: var(--ink);
    overflow: hidden;
  }
  .cash[open] {
    display: flex;
    flex-direction: column;
  }
  .cash::backdrop {
    background: rgba(60, 60, 60, 0.38);
  }
  .cash__head {
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 12px 16px 12px 20px;
    background: var(--surface);
    border-bottom: 1px solid var(--line);
  }
  .cash__head h2 {
    font-size: 20px;
    font-weight: 500;
    flex: 1;
  }
  .cash__paused {
    font-size: 14px;
    color: var(--accent);
    font-weight: 500;
  }
  .cash__body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(300px, 360px);
  }
  .pick {
    min-height: 0;
    display: flex;
    flex-direction: column;
    padding: 16px;
    overflow: hidden;
  }
  .search {
    position: relative;
    display: block;
    color: var(--ink2);
  }
  .search :global(svg) {
    position: absolute;
    left: 14px;
    top: 50%;
    transform: translateY(-50%);
    pointer-events: none;
  }
  .search input {
    width: 100%;
    min-height: 52px;
    padding: 10px 14px 10px 44px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
    font-size: 16px;
    color: var(--ink);
  }
  .search input:focus {
    outline: none;
    border-color: var(--ink);
  }
  .chips {
    display: flex;
    gap: 8px;
    overflow-x: auto;
    scrollbar-width: none;
    padding: 12px 0 4px;
    flex: none;
  }
  .chips button {
    flex: none;
    min-height: 48px;
    padding: 0 16px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
    color: var(--ink2);
    white-space: nowrap;
  }
  .chips button[aria-pressed='true'] {
    background: var(--ink);
    border-color: var(--ink);
    color: #fff;
    font-weight: 500;
  }
  .tiles {
    flex: 1;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
    align-content: start;
    gap: 8px;
    padding: 12px 0 24px;
  }
  .tile {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 6px;
    min-height: 84px;
    padding: 12px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
    text-align: left;
  }
  .tile:active:not(:disabled) {
    background: var(--beige);
  }
  .tile__name {
    font-weight: 500;
    padding-right: 26px; /* room for the quantity badge */
    line-height: 1.3;
  }
  .tile__row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    font-size: 14px;
  }
  .tile__opt {
    font-size: 13px;
    color: var(--ink2);
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .tile.is-out {
    background: var(--bg);
    color: var(--muted);
    cursor: not-allowed;
  }
  .soldtag {
    font-size: 13px;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink);
    border: 1px solid var(--line);
    padding: 1px 6px;
    border-radius: 2px;
    background: var(--surface);
  }
  .tile__n {
    position: absolute;
    top: 6px;
    right: 6px;
    min-width: 24px;
    height: 24px;
    padding: 0 6px;
    border-radius: 12px;
    background: var(--accent);
    color: #fff;
    font-size: 13px;
    font-weight: 600;
    display: grid;
    place-items: center;
  }
  .ticket {
    min-height: 0;
    display: flex;
    flex-direction: column;
    background: var(--surface);
    border-left: 1px solid var(--line);
    padding: 16px 16px 0;
    overflow-y: auto;
    overscroll-behavior: contain;
  }
  .tlines {
    margin-top: 8px;
    border-top: 1px solid var(--line);
  }
  .tline {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 0;
    border-bottom: 1px solid var(--line);
  }
  .tline__t {
    min-width: 0;
    line-height: 1.35;
  }
  .tline__t b {
    font-weight: 500;
    display: block;
  }
  .tline__t small {
    display: block;
    font-size: 14px;
    color: var(--ink2);
  }
  .tline__r {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 6px;
  }
  .tempty {
    padding: 16px 0;
  }
  .tform .field {
    margin-top: 12px;
  }
  .check {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    margin-top: 12px;
    padding: 0 14px;
    border: 1px solid var(--ink);
    border-radius: var(--r);
    font-weight: 500;
    cursor: pointer;
  }
  .check input {
    width: 24px;
    height: 24px;
    accent-color: var(--ink);
  }
  .hint {
    margin-top: 6px;
  }
  .tfoot {
    position: sticky;
    bottom: 0;
    margin-top: auto;
    padding: 12px 0 16px;
    background: var(--surface);
  }
  .ttotal {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    font-size: 18px;
    padding: 8px 0;
    border-top: 1px solid var(--line);
  }
  .ttotal b {
    font-size: 24px;
    font-weight: 500;
  }
  .tcreate {
    width: 100%;
    min-height: 60px;
    font-size: 18px;
    margin-top: 8px;
  }
  .tprice {
    font-size: 13px;
    margin-top: 6px;
  }
  .err {
    margin-top: 8px;
  }
  @media (max-width: 700px) {
    .cash__body {
      grid-template-columns: 1fr;
      overflow-y: auto;
    }
    .pick {
      overflow: visible;
    }
    .ticket {
      border-left: 0;
      border-top: 1px solid var(--line);
    }
  }
</style>
