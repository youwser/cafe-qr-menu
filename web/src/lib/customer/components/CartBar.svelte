<script lang="ts">
  // Red "View order (2) · RM 24.00" bar floating at the bottom of the menu: the next
  // step. Each time something is added it gives a small bounce and the count ticks up
  // (transform/opacity only, none with reduced motion). While online ordering is paused
  // it turns quiet (oat, "Paused") but still opens the order, so the customer can review
  // it; the cart page explains and keeps Pay disabled.
  import { resolve } from '$app/paths';
  import { t, tn } from '#lib/i18n/index.svelte.ts';
  import { formatSen } from '#lib/shared.ts';
  import DockedToast from './DockedToast.svelte';
  import Icon from './Icon.svelte';

  let {
    count,
    totalSen,
    paused = false
  }: { count: number; totalSen: number; paused?: boolean } = $props();

  let bar = $state<HTMLElement>();
  let num = $state<HTMLElement>();
  let prev = 0;

  $effect(() => {
    const n = count;
    const grew = n > prev;
    prev = n;
    if (!grew || !bar || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    bar.animate(
      [
        { transform: 'scale(1)' },
        { transform: 'scale(1.045)', offset: 0.35 },
        { transform: 'scale(0.99)', offset: 0.7 },
        { transform: 'scale(1)' }
      ],
      { duration: 420, easing: 'ease-out' }
    );
    num?.animate(
      [
        { transform: 'translateY(60%)', opacity: 0 },
        { transform: 'translateY(0)', opacity: 1 }
      ],
      { duration: 260, easing: 'cubic-bezier(0.34, 1.56, 0.64, 1)' }
    );
  });
</script>

{#if count > 0}
  <div class="bottombar" data-testid="bottom-bar">
    <DockedToast />
    <a
      bind:this={bar}
      class="cartbar"
      class:is-paused={paused}
      href={resolve('/(customer)/cart')}
      aria-label={t('menu.viewOrderLabel', {
        n: count,
        items: tn('cart.items', count),
        total: formatSen(totalSen),
        paused: paused ? ` ${t('menu.pausedPill')}` : ''
      })}
      data-testid="cart-bar"
    >
      <span class="lbl">
        {t('menu.viewOrder')}
        <span class="n"
          >(<span class="n__v" bind:this={num} data-testid="cart-bar-count">{count}</span>)</span
        >
        <span aria-hidden="true">·</span>
        <b data-testid="cart-bar-total">{formatSen(totalSen)}</b>
      </span>
      {#if paused}
        <span class="go"><Icon name="hold" size={14} stroke={2.2} />{t('menu.pausedPill')}</span>
      {:else}
        <Icon name="next" size={16} stroke={2} />
      {/if}
    </a>
  </div>
{/if}

<style>
  .cartbar {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 10px;
    width: 100%;
    min-height: 58px;
    padding: 0 22px;
    border-radius: var(--pill);
    background: var(--accent);
    color: #fff;
    box-shadow: var(--shadow-go);
    font-size: 1rem;
    font-weight: 600;
    text-decoration: none;
  }
  .lbl {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0 6px;
  }
  .n {
    display: inline-flex;
    overflow: hidden;
  }
  .n__v {
    display: inline-block;
    min-width: 0.6em;
    text-align: center;
  }
  b {
    font-weight: 600;
  }
  .go {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 0.875rem;
  }
  .cartbar.is-paused {
    justify-content: space-between;
    background: var(--line);
    color: #5b4e44;
    box-shadow: none;
    font-weight: 500;
  }
</style>
