<script lang="ts">
  // Shell for the customer pages (menu, cart, status, mock gateway): one polite live
  // region + toast, and the DEMO bar in demo builds only.
  import { onMount } from 'svelte';
  import { afterNavigate, beforeNavigate } from '$app/navigation';
  import { settleBasket } from '#lib/customer/basket.svelte.ts';
  import { live } from '#lib/customer/live.svelte.ts';
  import { ORDERS_KEY } from '#lib/customer/persist.ts';
  import { clearGhosts, MOTION, reduceMotion, toastOut } from '#lib/motion.ts';

  let { children } = $props();

  // A paid order's items leave the basket, whichever page or tab heard of the payment.
  onMount(() => {
    settleBasket();
    const onStorage = (e: StorageEvent) => {
      if (e.key === ORDERS_KEY) settleBasket();
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  });

  // iOS Safari only applies :active (the press feedback in app.css) when the page has a
  // touch listener. Passive and empty: it never delays scrolling.
  onMount(() => {
    const noop = () => {};
    document.addEventListener('touchstart', noop, { passive: true });
    return () => document.removeEventListener('touchstart', noop);
  });

  // A toast belongs to the page it was shown on: the "Added …" toast must not follow
  // the customer onto the cart, over the name field (shallow sheet routes keep it).
  // a fading sheet copy belongs to the page it closed on
  beforeNavigate(() => clearGhosts());

  afterNavigate((nav) => {
    if (nav.from && nav.from.url.pathname !== nav.to?.url.pathname) live.hideToast();
    slide(
      nav.from?.url.pathname,
      nav.to?.url.pathname,
      nav.type,
      nav.type === 'popstate' ? nav.delta : undefined
    );
  });

  /**
   * Direction of travel: menu → cart → (gateway) → status slides in from the right
   * (forward), Back slides in from the left. Only the incoming page moves (24 px and a
   * fade, 240 ms ease-out): the old page is already gone in an SPA, so there is no exit
   * to shorten. Not the View Transitions API: while one runs, taps hit the root instead
   * of the page (it would block taps). The bars at the bottom live outside <main>, so
   * the transform never moves them. Off under reduced motion.
   */
  const depth = (p: string) =>
    p.includes('/order/') ? 3 : p.includes('/pay/') ? 2 : p.endsWith('/cart') ? 1 : 0;
  function slide(from: string | undefined, to: string | undefined, type: string, delta?: number) {
    if (!from || !to || from === to || reduceMotion()) return;
    const back = type === 'popstate' ? (delta ?? 0) < 0 : depth(to) < depth(from);
    const forward = type === 'popstate' ? (delta ?? 0) > 0 : depth(to) > depth(from);
    if (!back && !forward) return;
    const main = document.querySelector<HTMLElement>('main.cust');
    if (!main || typeof main.animate !== 'function') return;
    main.dataset.slide = back ? 'back' : 'forward';
    main.animate(
      [
        { transform: `translateX(${back ? -24 : 24}px)`, opacity: 0.6 },
        { transform: 'none', opacity: 1 }
      ],
      { duration: MOTION.enter, easing: MOTION.ease }
    );
  }

  // Inline MODE check so production builds drop the demo bar and its import entirely.
  const demoBar =
    import.meta.env.MODE === 'demo' ? import('#lib/demo/CustomerDemoBar.svelte') : null;
</script>

{#if demoBar}
  <!-- reserve the bar's height so its async load does not shift the page (CLS) -->
  <div class="demoslot">{#await demoBar then m}<m.default />{/await}</div>
{/if}

<!-- clips sideways only (no scroll box: sticky tabs and fixed bars behave as before), so
     a page sliding in never makes the page wider (phones would zoom out for that) -->
<div class="pageclip">{@render children()}</div>

<div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="live">{live.message}</div>
<!-- floating only where no bottom bar shows it docked (DockedToast) -->
{#if live.toast && live.docks === 0}
  {@const toast = live.toast}
  <div
    class="toast"
    class:has-action={!!toast.action}
    aria-hidden={toast.action ? undefined : 'true'}
    data-testid="toast"
    out:toastOut={{ x: '-50%', handoff: !!live.toast }}
  >
    {#key toast.id}
      <span class="toast__in"
        >{toast.text}{#if toast.action}<button
            type="button"
            class="toast__act"
            onclick={() => {
              const run = toast.action!.run;
              live.hideToast();
              run();
            }}>{toast.action.label}</button
          >{/if}</span
      >
    {/key}
  </div>
{/if}

<style>
  .pageclip {
    overflow-x: clip;
  }
  .demoslot {
    min-height: 57px;
  }
  .toast {
    position: fixed;
    z-index: 40;
    left: 50%;
    bottom: calc(104px + var(--safe-b));
    transform: translateX(-50%);
    width: max-content;
    max-width: calc(100% - 32px);
    min-height: 48px;
    display: flex;
    align-items: center;
    padding: 12px 20px;
    border-radius: var(--pill);
    background: var(--ink);
    color: var(--surface);
    box-shadow: var(--shadow-btn);
    font-size: 0.9375rem;
    pointer-events: none;
    animation: toast-in 0.19s ease-out;
  }
  .toast__in {
    display: flex;
    align-items: center;
    gap: 12px;
    animation: toast-swap 0.19s ease-out;
  }
  .toast.has-action {
    gap: 12px;
    padding: 4px 4px 4px 20px;
    pointer-events: auto;
  }
  .toast__act {
    flex: none;
    min-width: 72px;
    min-height: 48px;
    padding: 0 16px;
    border-radius: var(--pill);
    background: var(--surface);
    color: var(--ink);
    font-weight: 600;
  }
  @keyframes toast-swap {
    from {
      opacity: 0;
    }
  }
  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translate(-50%, 8px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .toast,
    .toast__in {
      animation: none;
    }
  }
</style>
