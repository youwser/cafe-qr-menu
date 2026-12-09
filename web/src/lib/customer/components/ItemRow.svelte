<script lang="ts">
  import type { MenuItem } from '#lib/customer/types.ts';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import Icon from './Icon.svelte';
  import ProductIcon from './ProductIcon.svelte';

  let {
    item,
    inCart,
    quickAdd,
    onopen,
    onadd
  }: {
    item: MenuItem;
    inCart: number;
    /** No options: "+" adds straight to the cart. */
    quickAdd: boolean;
    onopen: (item: MenuItem) => void;
    onadd: (item: MenuItem) => void;
  } = $props();

  const out = $derived(item.sold_out);
</script>

<li class="item" class:is-out={out} data-item-id={item.id} data-testid="menu-item">
  <button
    type="button"
    class="item__main"
    aria-disabled={out ? 'true' : undefined}
    aria-describedby={out ? `so-${item.id}` : undefined}
    onclick={() => onopen(item)}
  >
    <span class="ph"><ProductIcon name={item.icon} /></span>
    <span class="txt">
      <span class="name">{item.name}</span>
      {#if item.description}<span class="desc">{item.description}</span>{/if}
      <span class="row">
        <span class="price">{formatSen(item.price_sen)}</span>
        {#if out}<span class="soldtag" id={`so-${item.id}`}>{t('menu.soldOut')}</span>{/if}
        {#if inCart > 0}<span class="incart" data-testid="in-cart"
            >{t('menu.inOrder', { n: inCart })}</span
          >{/if}
      </span>
    </span>
  </button>
  <button
    type="button"
    class="add"
    disabled={out}
    aria-label={out
      ? t('menu.isSoldOut', { name: item.name })
      : quickAdd
        ? t('menu.add', { name: item.name })
        : t('menu.choose', { name: item.name })}
    onclick={() => (quickAdd ? onadd(item) : onopen(item))}
    data-testid="quick-add"><Icon name="plus" /></button
  >
</li>

<style>
  .item {
    display: flex;
    align-items: center;
    gap: 12px;
    border-bottom: 1px solid var(--line);
  }
  .item__main {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 14px;
    align-items: flex-start;
    padding: 16px 0;
    text-align: left;
  }
  .ph {
    flex: none;
    width: 72px;
    height: 72px;
    padding: 16px;
    border-radius: var(--r);
    background: var(--beige);
    color: var(--kraft);
  }
  .txt {
    flex: 1;
    min-width: 0;
  }
  .name {
    display: block;
    font-size: 16px;
    font-weight: 500;
    line-height: 1.35;
  }
  .desc {
    display: block;
    margin-top: 4px;
    font-size: 15px;
    line-height: 1.45;
    color: var(--ink2);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    margin-top: 6px;
  }
  .incart {
    font-size: 14px;
    font-weight: 500;
    color: var(--accent);
  }
  .soldtag {
    padding: 1px 6px;
    border: 1px solid var(--ink);
    border-radius: 2px;
    background: var(--surface);
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink);
  }
  .add {
    flex: none;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border: 1px solid var(--ink);
    border-radius: var(--r);
    background: var(--surface);
  }
  /* Sold out: badge + muted text that still meets AA (--ink2 on --bg is about 6.4:1).
     Only the decorative picture is faded. */
  .is-out .ph {
    opacity: 0.45;
  }
  .is-out .name,
  .is-out .price {
    color: var(--ink2);
  }
  .is-out .price {
    text-decoration: line-through;
  }
  .is-out .add {
    border-color: var(--line);
    color: var(--muted);
    cursor: not-allowed;
  }
</style>
