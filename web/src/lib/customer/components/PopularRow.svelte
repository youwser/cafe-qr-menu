<script lang="ts">
  // "Popular" row at the top of the menu: the owner's few starred items
  // (menu_items.featured) as small cards in one horizontal strip, so a first choice is
  // one glance away. The page hides the row when nothing is featured or while searching,
  // and leaves sold-out items out.
  import type { MenuItem } from '#lib/customer/types.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import ItemPic from './ItemPic.svelte';

  let {
    items,
    onopen
  }: {
    items: MenuItem[];
    onopen: (item: MenuItem) => void;
  } = $props();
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
    width: 9.5rem;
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
    margin-bottom: 8px;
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
</style>
