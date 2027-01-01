<script lang="ts">
  import { itemDescription, itemName } from '#lib/customer/names.ts';
  // One menu line: name with its price right-aligned on the same line (weight 500, ink:
  // a price column you can scan), the description under it, and a round "+" on the right. Once the
  // item is in the order the "+" becomes a dark − n + pill. Sold out: muted name (still
  // AA), a badge, and a dashed, disabled "+".
  import type { MenuItem } from '#lib/customer/types.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import Icon from './Icon.svelte';
  import ItemPic from './ItemPic.svelte';

  let {
    item,
    inCart,
    quickAdd,
    q = '',
    browse = false,
    hold = false,
    onopen,
    onadd,
    onless
  }: {
    item: MenuItem;
    inCart: number;
    /** No options: "+" adds straight to the cart. */
    quickAdd: boolean;
    /** Search text to highlight in the name. */
    q?: string;
    /** Online ordering paused: the row can be read and opened, not added. */
    browse?: boolean;
    /** The cached menu is being refreshed: the "+" waits (disabled) for the fresh one. */
    hold?: boolean;
    onopen: (item: MenuItem) => void;
    onadd: (item: MenuItem) => void;
    /** "−" on the in-order pill: one less of this item. */
    onless: (item: MenuItem) => void;
  } = $props();

  const out = $derived(item.sold_out);
  const addLabel = $derived(
    out
      ? t('menu.isSoldOut', { name: itemName(item) })
      : quickAdd
        ? inCart > 0
          ? t('cart.more', { name: itemName(item) })
          : t('menu.add', { name: itemName(item) })
        : t('menu.choose', { name: itemName(item) })
  );

  // split the name around the first case-insensitive match of the query
  const hit = $derived.by(() => {
    const needle = q.trim().toLowerCase();
    const at = needle ? itemName(item).toLowerCase().indexOf(needle) : -1;
    if (at < 0) return null;
    const n = itemName(item);
    return [n.slice(0, at), n.slice(at, at + needle.length), n.slice(at + needle.length)];
  });
</script>

<li class="item" class:is-out={out} data-item-id={item.id} data-testid="menu-item">
  <button
    type="button"
    class="item__main"
    aria-disabled={out ? 'true' : undefined}
    aria-describedby={out ? `so-${item.id}` : undefined}
    onclick={() => onopen(item)}
  >
    <span class="tile" aria-hidden="true" data-testid="item-pic"
      ><ItemPic src={item.image_url} icon={item.icon} /></span
    >
    <span class="txt">
      <span class="top">
        <span class="nm">
          <span class="name"
            >{#if hit}{hit[0]}<mark>{hit[1]}</mark>{hit[2]}{:else}{itemName(item)}{/if}</span
          >
          {#if out}<span class="soldtag" id={`so-${item.id}`}>{t('menu.soldOut')}</span>{/if}
        </span>
        <span class="price" data-testid="item-price">{formatSen(item.price_sen)}</span>
      </span>
      {#if item.description}<span class="sub desc">{itemDescription(item)}</span>{/if}
    </span>
  </button>

  {#if browse}
    <!-- browse-only (paused): no add controls -->
  {:else if inCart > 0 && !out}
    <div
      class="qty pop"
      role="group"
      aria-label={t('menu.inOrder', { n: inCart })}
      data-testid="in-cart"
    >
      <button
        type="button"
        aria-label={t('cart.less', { name: itemName(item) })}
        onclick={() => onless(item)}
        data-testid="menu-less"><Icon name="minus" size={14} stroke={2} /></button
      >
      <span class="qty__n" aria-hidden="true">{inCart}</span>
      <button
        type="button"
        aria-label={addLabel}
        disabled={hold}
        onclick={() => (quickAdd ? onadd(item) : onopen(item))}
        data-testid="quick-add"><Icon name="plus" size={14} stroke={2} /></button
      >
    </div>
  {:else}
    <button
      type="button"
      class="add"
      disabled={out || hold}
      aria-label={addLabel}
      onclick={() => (quickAdd ? onadd(item) : onopen(item))}
      data-testid="quick-add"><Icon name="plus" size={16} stroke={1.8} /></button
    >
  {/if}
</li>

<style>
  .item {
    display: flex;
    align-items: center;
    gap: 16px;
    border-bottom: 1px solid var(--line);
  }
  .item:last-child {
    border-bottom: 0;
  }
  .item__main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 0;
    text-align: left;
  }
  .txt {
    flex: 1;
    min-width: 0;
  }
  /* fixed 46px tile: a picture or the line drawing on caramel, never a broken image */
  .tile {
    flex: none;
    width: 46px;
    height: 46px;
    border-radius: var(--radius-sm);
    background: var(--caramel);
    color: var(--stroke);
    overflow: hidden;
  }
  .tile :global(.picon) {
    padding: 7px;
  }
  /* 200 % text on a small phone (≤ 240 CSS px): the name and price need the room. */
  @media (max-width: 240px) {
    .tile {
      display: none;
    }
    .top {
      flex-wrap: wrap;
    }
  }
  /* name (+ sold-out tag) left, price right on the same line: one price column */
  .top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
  }
  .nm {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    min-width: 0;
  }
  .price {
    flex: none;
    font-size: 0.9375rem;
    font-weight: 500;
    line-height: 1.4;
    letter-spacing: 0.01em;
    white-space: nowrap;
    color: var(--ink);
  }
  .name {
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.4;
  }
  mark {
    padding: 0 2px;
    border-radius: 4px;
    background: var(--caramel);
    color: inherit;
  }
  .sub {
    display: block;
    margin-top: 3px;
    font-size: 0.8125rem;
    line-height: 1.45;
    color: var(--ink2);
  }
  .soldtag {
    padding: 2px 10px;
    border-radius: var(--pill);
    background: var(--line);
    font-size: 0.8125rem;
    font-weight: 600;
    letter-spacing: 0.08em;
    line-height: 1.4;
    text-transform: uppercase;
    color: #5b4e44;
  }
  .add {
    flex: none;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border: 1px solid var(--control);
    border-radius: 50%;
    color: var(--ink);
  }
  .qty {
    flex: none;
    display: flex;
    align-items: center;
    height: 44px;
    border-radius: var(--pill);
    background: var(--ink);
    color: var(--surface);
  }
  .qty button {
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: inherit;
  }
  .qty__n {
    min-width: 12px;
    text-align: center;
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .qty button:focus-visible {
    outline-color: var(--surface);
    outline-offset: -4px;
  }
  /* Sold out: muted text that still meets AA (--ink2 on --bg is 5.5:1); no opacity. */
  .is-out .name,
  .is-out .price {
    color: var(--ink2);
  }
  .is-out .tile {
    background: var(--oat);
    color: var(--muted-icon);
  }
  .add:disabled {
    color: var(--muted-icon);
    cursor: default;
  }
  .qty button:disabled {
    opacity: 0.5;
  }
  .is-out .add {
    border-style: dashed;
    color: var(--muted-icon);
    cursor: not-allowed;
  }
</style>
