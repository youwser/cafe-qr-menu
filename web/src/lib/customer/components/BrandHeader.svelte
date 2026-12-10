<script lang="ts">
  // Top row of the menu: the business name as a small spaced-caps wordmark (from
  // settings, so it stays data-driven) and a quiet open / paused state.
  import { t } from '#lib/i18n/index.svelte.ts';

  let {
    name,
    paused = null,
    offline = false
  }: { name: string; paused?: boolean | null; offline?: boolean } = $props();
  // "Kopi Kinari (placeholder)" -> "Kopi Kinari": the wordmark shows the name only
  const short = $derived(/^(.*?)\s*\(.*\)\s*$/.exec(name)?.[1] || name);
</script>

<header class="crow hdr">
  <h1 class="wordmark">{short}</h1>
  <p class="crow__aside">
    {#if offline}
      <span class="dot is-off" aria-hidden="true"></span>
      <span>{t('offline.badge')}</span>
      <span aria-hidden="true">·</span>
    {:else if paused !== null}
      <span class="dot dot--live" class:is-paused={paused} aria-hidden="true"></span>
      <span data-testid="open-pill">{paused ? t('menu.pausedPill') : t('menu.open')}</span>
      <span aria-hidden="true">·</span>
    {/if}
    <span>{t('app.takeaway')}</span>
  </p>
</header>

<style>
  .hdr {
    flex-wrap: wrap;
    padding-top: 24px;
  }
  h1 {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .crow__aside {
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 4px 8px;
  }
  .dot.is-paused {
    background: var(--label);
    animation: fade 2.8s ease-in-out infinite;
  }
  .dot.is-off {
    border: 1.5px solid var(--label);
    background: none;
  }
  .dot.is-paused::after {
    display: none;
  }
  @keyframes fade {
    0%,
    100% {
      opacity: 1;
    }
    50% {
      opacity: 0.45;
    }
  }
</style>
