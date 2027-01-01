<script lang="ts">
  import { itemName } from '#lib/customer/names.ts';
  // "This week" card above the menu: the first available item in the specials
  // category (the owner features a drink by putting it there). Same add behaviour as
  // the item's own row: straight in when it has no options, else the options page.
  import type { MenuItem } from '#lib/customer/types.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import ItemPic from './ItemPic.svelte';

  let {
    item,
    quickAdd,
    browse = false,
    hold = false,
    onopen,
    onadd
  }: {
    item: MenuItem;
    quickAdd: boolean;
    /** Online ordering paused: no add / choose button. */
    browse?: boolean;
    /** The cached menu is being refreshed: the button waits (disabled). */
    hold?: boolean;
    onopen: (item: MenuItem) => void;
    onadd: (item: MenuItem) => void;
  } = $props();
</script>

<section class="feat" aria-labelledby="feat-h" data-testid="featured">
  <div class="txt">
    <p class="eyebrow">{t('menu.thisWeek')}</p>
    <h2 class="head name" id="feat-h">{itemName(item)}</h2>
    <p class="price">{formatSen(item.price_sen)}</p>
  </div>
  {#if !browse}
    <button
      type="button"
      class="pbtn pbtn--go add"
      aria-describedby="feat-h"
      disabled={hold}
      onclick={() => (quickAdd ? onadd(item) : onopen(item))}
      >{quickAdd ? t('menu.addToOrder') : t('menu.chooseOptions')}</button
    >
  {/if}
  <div class="art" aria-hidden="true">
    {#if !item.image_url && item.has_temp && !item.iced_only && item.icon !== 'cup'}
      <svg
        class="steam"
        width="80"
        height="40"
        viewBox="0 0 48 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        ><path d="M21 20c-2-2.5 2-4 0-7" /><path d="M28 20c-2-2.5 2-4 0-7" /></svg
      >
    {/if}
    <span class="pic" data-testid="item-pic"
      ><ItemPic src={item.image_url} icon={item.icon} eager /></span
    >
  </div>
</section>

<style>
  .feat {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 16px;
    min-height: 196px;
    margin: 22px var(--gutter) 0;
    padding: 24px 150px 22px 24px;
    border-radius: var(--radius-lg);
    background: var(--caramel);
    overflow: hidden;
  }
  .name {
    margin-top: 8px;
    font-size: 1.375rem;
    line-height: 1.2;
  }
  .price {
    margin-top: 6px;
    font-size: 0.875rem;
    color: var(--ink2);
  }
  .add {
    align-self: flex-start;
    min-height: 44px;
    padding: 0 20px;
    font-size: 0.875rem;
    box-shadow: none;
  }
  .art {
    position: absolute;
    top: 0;
    right: 10px;
    bottom: 0;
    width: 150px;
    display: grid;
    place-items: center;
    color: var(--stroke);
  }
  .steam {
    position: absolute;
    top: 18px;
  }
  .pic {
    width: 104px;
    height: 104px;
    margin-top: 26px;
    border-radius: var(--radius);
    overflow: hidden;
  }
  @media (max-width: 340px) {
    .feat {
      padding-right: 110px;
    }
    .art {
      width: 110px;
    }
    .pic {
      width: 80px;
      height: 80px;
    }
  }
</style>
