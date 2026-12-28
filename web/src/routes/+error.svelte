<script lang="ts">
  // The one error page: unknown address, or a page that could not be loaded. SvelteKit
  // fetches it at start-up with the root layout, so it also works once the signal is
  // gone. "Back to menu" navigates inside the app (no network needed for the menu);
  // "Try again" reloads only when online, never into the browser's offline page.
  import { onMount } from 'svelte';
  import { resolve } from '$app/paths';
  import { page } from '$app/state';
  import { initLocale, t } from '#lib/i18n/index.svelte.ts';

  let online = $state(true);
  const notFound = $derived(page.status === 404);
  // staff screens are English only and have their own home
  const staff = $derived(page.url.pathname.startsWith(resolve('/staff')));
  const title = $derived(
    notFound ? t('error.notFoundTitle') : online ? t('error.title') : t('error.offlineTitle')
  );

  onMount(() => {
    if (!staff) void initLocale();
    const set = () => (online = navigator.onLine);
    set();
    window.addEventListener('online', set);
    window.addEventListener('offline', set);
    return () => {
      window.removeEventListener('online', set);
      window.removeEventListener('offline', set);
    };
  });
</script>

<svelte:head><title>{title}</title></svelte:head>

<main class="cust err" data-testid="error-page">
  <h1 class="head">{title}</h1>
  <p role="status">
    {notFound ? t('error.notFound') : online ? t('error.body') : t('error.offline')}
  </p>
  {#if !notFound}
    <button
      type="button"
      class="pbtn pbtn--go pbtn--lg"
      data-testid="error-retry"
      onclick={() => {
        online = navigator.onLine;
        if (online) location.reload();
      }}>{t('app.retry')}</button
    >
  {/if}
  <a
    class="pbtn pbtn--lg"
    class:pbtn--go={notFound}
    class:pbtn--ghost={!notFound}
    href={staff ? resolve('/staff') : resolve('/(customer)')}
    data-testid="error-home">{staff ? 'Back to staff' : t('order.startOver')}</a
  >
</main>

<style>
  .err {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
    padding: 72px var(--gutter) 32px;
    text-align: center;
  }
  h1 {
    font-size: 1.75rem;
    line-height: 1.3;
  }
  p {
    max-width: 300px;
    line-height: 1.6;
    color: var(--ink2);
  }
  .pbtn {
    min-width: 220px;
    min-height: 52px;
  }
</style>
