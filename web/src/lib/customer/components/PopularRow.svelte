<script lang="ts">
  // "Popular" row at the top of the menu: the owner's few starred items
  // (menu_items.featured) as small cards in one horizontal strip, so a first choice is
  // one glance away. The page hides the row when nothing is featured or while searching,
  // and leaves sold-out items out.
  // "Add" puts the item in the order in one tap with its default options (hot, regular,
  // normal sugar, no extras); "Customise" opens the item page. While online ordering is
  // paused the cards can only be opened.
  // After an Add the button's "+ Add" crossfades to "✓ Added" (180 ms, a soft blur) for
  // a moment, then back. Both labels share one grid cell, so the button never changes
  // size, and it stays tappable throughout (another tap adds another one). Reduced
  // motion: the label swaps instantly.
  import type { MenuItem } from '#lib/customer/types.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import { needsOptions } from '../menu.ts';
  import Icon from './Icon.svelte';
  import ItemPic from './ItemPic.svelte';

  let {
    items,
    browse = false,
    hold = false,
    onopen,
    onadd
  }: {
    items: MenuItem[];
    /** Online ordering paused: no Add / Customise. */
    browse?: boolean;
    /** The cached menu is being refreshed: Add waits (disabled) for the fresh one. */
    hold?: boolean;
    onopen: (item: MenuItem) => void;
    /** Returns true when the item went into the order. */
    onadd: (item: MenuItem) => boolean;
  } = $props();

  const ADDED_MS = 1400;
  let added = $state<Record<string, boolean>>({});
  // not reactive: timer handles only
  const timers: Record<string, ReturnType<typeof setTimeout>> = {};

  function add(item: MenuItem) {
    if (hold || !onadd(item)) return;
    clearTimeout(timers[item.id]);
    added[item.id] = true;
    timers[item.id] = setTimeout(() => {
      added[item.id] = false;
      delete timers[item.id];
    }, ADDED_MS);
  }

  $effect(() => () => Object.values(timers).forEach((x) => clearTimeout(x)));
</script>

<section class="popular" aria-labelledby="popular-h" data-testid="popular">
  <h2 class="eyebrow popular__h" id="popular-h">{t('menu.popularRow')}</h2>
  <ul class="strip">
    {#each items as item (item.id)}
      <li
        class="card"
        data-testid="popular-item"
        data-popular-id={item.id}
        data-category={item.category_id}
      >
        <button type="button" class="card__main" onclick={() => onopen(item)}>
          <span class="tile" aria-hidden="true"
            ><ItemPic src={item.image_url} icon={item.icon} eager /></span
          >
          <span class="name">{item.name}</span>
          <span class="price">{formatSen(item.price_sen)}</span>
        </button>
        {#if !browse}
          <div class="card__acts">
            <button
              type="button"
              class="add"
              class:is-added={added[item.id]}
              disabled={hold}
              aria-label={t('menu.add', { name: item.name })}
              onclick={() => add(item)}
              data-testid="popular-add"
              data-state={added[item.id] ? 'added' : 'idle'}
              ><span class="lay lay--add"
                ><Icon name="plus" size={14} stroke={2} />{t('menu.addShort')}</span
              ><span class="lay lay--ok" aria-hidden="true"
                ><Icon name="check" size={14} stroke={2.2} />{t('menu.addedShort')}</span
              ></button
            >
            {#if needsOptions(item)}
              <button
                type="button"
                class="cust"
                aria-label={t('menu.customise', { name: item.name })}
                onclick={() => onopen(item)}
                data-testid="popular-customise">{t('menu.customiseShort')}</button
              >
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
</section>

<style>
  .popular {
    margin-top: 22px;
  }
  .popular__h {
    padding: 0 var(--gutter);
  }
  /* one strip that scrolls sideways; the next card peeks in at the edge */
  .strip {
    display: flex;
    gap: 12px;
    margin-top: 10px;
    padding: 2px var(--gutter) 4px;
    overflow-x: auto;
    scroll-snap-type: x proximity;
    scroll-padding-inline: var(--gutter);
    scrollbar-width: none;
    list-style: none;
  }
  .strip::-webkit-scrollbar {
    display: none;
  }
  .card {
    flex: none;
    width: 11.5rem;
    display: flex;
    flex-direction: column;
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow-soft);
    scroll-snap-align: start;
  }
  .card__main {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: 12px 14px 10px;
    text-align: left;
  }
  .tile {
    width: 46px;
    height: 46px;
    margin-bottom: 6px;
    border-radius: var(--radius-sm);
    background: var(--caramel);
    color: var(--stroke);
    overflow: hidden;
  }
  .tile :global(.picon) {
    padding: 7px;
  }
  .name {
    font-size: 0.9375rem;
    font-weight: 500;
    line-height: 1.35;
  }
  .price {
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .card__acts {
    margin-top: auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 4px;
    padding: 0 8px 10px 10px;
  }
  /* quiet roasted-brown pill: red stays for the next step (the cart bar) */
  .add {
    display: inline-grid;
    align-items: center;
    min-height: 44px;
    padding: 0 14px;
    border-radius: var(--pill);
    background: var(--ink);
    color: var(--surface);
    font-size: 0.875rem;
    font-weight: 600;
  }
  /* both labels in one cell: the wider one sets the size, so nothing moves */
  .lay {
    grid-area: 1 / 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    transition:
      opacity 150ms ease-out,
      filter 150ms ease-out;
  }
  .lay--ok {
    opacity: 0;
    filter: blur(2px);
  }
  /* .add.is-added / .add:not(): one class more than the base rules (scoped selectors
     tie otherwise, and the minifier may reorder them) */
  .add.is-added .lay--ok,
  .add:not(.is-added) .lay--add {
    opacity: 1;
    filter: none;
    transition-duration: 180ms;
  }
  .add.is-added .lay--add {
    opacity: 0;
    filter: blur(2px);
  }
  .add:disabled {
    background: var(--control);
    cursor: default;
  }
  .cust {
    min-height: 44px;
    padding: 0 6px;
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--label);
    text-decoration: underline;
    text-underline-offset: 3px;
  }
</style>
