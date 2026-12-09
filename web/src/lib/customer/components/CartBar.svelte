<script lang="ts">
  import { resolve } from '$app/paths';
  import { t, tn } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import Icon from './Icon.svelte';

  let { count, totalSen }: { count: number; totalSen: number } = $props();
</script>

{#if count > 0}
  <div class="bottombar">
    <a class="cartbar" href={resolve('/(customer)/cart')} data-testid="cart-bar">
      <span class="left">
        <span class="count" aria-hidden="true" data-testid="cart-bar-count">{count}</span>
        <span class="sr-only">{tn('cart.items', count)},</span>
        <b data-testid="cart-bar-total">{formatSen(totalSen)}</b>
      </span>
      <span class="go">{t('menu.viewOrder')}<Icon name="next" size={20} /></span>
    </a>
  </div>
{/if}

<style>
  .cartbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    min-height: 56px;
    padding: 0 18px 0 12px;
    border-radius: var(--r);
    background: var(--accent);
    color: #fff;
    text-decoration: none;
  }
  .left {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .count {
    min-width: 28px;
    height: 28px;
    padding: 0 6px;
    display: grid;
    place-items: center;
    border-radius: 14px;
    background: #fff;
    color: var(--accent);
    font-size: 14px;
    font-weight: 600;
  }
  b {
    font-weight: 500;
  }
  .go {
    display: flex;
    align-items: center;
    gap: 6px;
    font-weight: 500;
  }
</style>
