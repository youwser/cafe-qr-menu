<script lang="ts">
  // Shell for the customer pages (menu, cart, status, mock gateway): one polite live
  // region + toast, and the DEMO bar in demo builds only.
  import { onMount } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { live } from '#lib/customer/live.svelte.ts';

  let { children } = $props();

  // iOS Safari only applies :active (the press feedback in app.css) when the page has a
  // touch listener. Passive and empty: it never delays scrolling.
  onMount(() => {
    const noop = () => {};
    document.addEventListener('touchstart', noop, { passive: true });
    return () => document.removeEventListener('touchstart', noop);
  });

  // A toast belongs to the page it was shown on: the "Added …" toast must not follow
  // the customer onto the cart, over the name field (shallow sheet routes keep it).
  afterNavigate((nav) => {
    if (nav.from && nav.from.url.pathname !== nav.to?.url.pathname) live.hideToast();
  });

  // Inline MODE check so production builds drop the demo bar and its import entirely.
  const demoBar =
    import.meta.env.MODE === 'demo' ? import('#lib/demo/CustomerDemoBar.svelte') : null;
</script>

{#if demoBar}
  <!-- reserve the bar's height so its async load does not shift the page (CLS) -->
  <div class="demoslot">{#await demoBar then m}<m.default />{/await}</div>
{/if}

{@render children()}

<div class="sr-only" aria-live="polite" aria-atomic="true" data-testid="live">{live.message}</div>
<!-- floating only where no bottom bar shows it docked (DockedToast) -->
{#if live.toast && live.docks === 0}
  {@const toast = live.toast}
  {#key toast.id}
    <div
      class="toast"
      class:has-action={!!toast.action}
      aria-hidden={toast.action ? undefined : 'true'}
      data-testid="toast"
    >
      {toast.text}{#if toast.action}<button
          type="button"
          class="toast__act"
          onclick={() => {
            const run = toast.action!.run;
            live.hideToast();
            run();
          }}>{toast.action.label}</button
        >{/if}
    </div>
  {/key}
{/if}

<style>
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
    animation: toast-in 0.18s ease-out;
  }
  .toast.has-action {
    gap: 12px;
    padding: 4px 4px 4px 20px;
    pointer-events: auto;
  }
  .toast__act {
    flex: none;
    min-width: 72px;
    min-height: 44px;
    padding: 0 16px;
    border-radius: var(--pill);
    background: var(--surface);
    color: var(--ink);
    font-weight: 600;
  }
  @keyframes toast-in {
    from {
      opacity: 0;
      transform: translate(-50%, 8px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .toast {
      animation: none;
    }
  }
</style>
