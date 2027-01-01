<script lang="ts">
  // The cached (stale-while-revalidate) menu, said plainly:
  //   - while the refresh is on its way: a quiet "Updating menu…" pill pinned at the top
  //     (laid over the page, so it never moves the menu when it goes);
  //   - if the refresh failed while online: an inline "Menu may be out of date · Retry"
  //     notice (the page keeps Add and Pay blocked until a fresh menu loads).
  // Offline, the header already says so; the menu reloads when the connection is back.
  import type { Snippet } from 'svelte';
  import { t } from '#lib/i18n/index.svelte.ts';
  import { menuStore } from '../menu.svelte.ts';
  import Banner from './Banner.svelte';

  let { children }: { children?: Snippet } = $props();

  let online = $state(true);

  $effect(() => {
    online = navigator.onLine;
    const on = () => {
      online = true;
      if (menuStore.refreshFailed) void menuStore.load();
    };
    const off = () => (online = false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  });
</script>

{#if menuStore.menu && menuStore.stale && !menuStore.refreshFailed}
  <p class="updating" role="status" data-testid="menu-updating">
    <span class="spin" aria-hidden="true"></span>{t('menu.updating')}
  </p>
{/if}
{#if menuStore.refreshFailed && online}
  <div class="stale">
    <Banner icon="alert" title={t('menu.stale')} testid="menu-stale">
      {#if children}{@render children()}{/if}
      <button type="button" class="pbtn pbtn--ghost retry" onclick={() => menuStore.load()}
        >{t('menu.staleRetry')}</button
      >
    </Banner>
  </div>
{/if}

<style>
  .updating {
    position: fixed;
    top: calc(env(safe-area-inset-top, 0px) + 10px);
    left: 50%;
    z-index: 30;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 8px;
    max-width: calc(100% - 2 * var(--gutter));
    padding: 6px 14px;
    border-radius: var(--pill);
    background: var(--surface);
    box-shadow:
      var(--shadow-soft),
      0 0 0 1px var(--line);
    color: var(--ink2);
    font-size: 0.8125rem;
    white-space: nowrap;
    pointer-events: none;
  }
  .spin {
    flex: none;
    width: 12px;
    height: 12px;
    border: 2px solid var(--control);
    border-top-color: var(--ink2);
    border-radius: 50%;
    animation: spin 0.9s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .spin {
      animation: none;
    }
  }
  .stale {
    padding: 20px var(--gutter) 0;
  }
  .retry {
    margin-top: 10px;
  }
</style>
