<script lang="ts">
  // Top row of the menu: the business name as a small spaced-caps wordmark (from
  // settings, so it stays data-driven) and a quiet open / paused state.
  import { t } from '#lib/i18n/index.svelte.ts';

  import Icon from './Icon.svelte';
  import LangSelect from './LangSelect.svelte';

  let {
    name,
    paused = null,
    offline = false,
    closed = false,
    onabout
  }: {
    name: string;
    paused?: boolean | null;
    offline?: boolean;
    /** Outside the online ordering hours. */
    closed?: boolean;
    /** Business info exists: a small (i) button opens the About sheet. */
    onabout?: () => void;
  } = $props();
  // "Kopi Kinari (placeholder)" -> "Kopi Kinari": the wordmark shows the name only
  const short = $derived(/^(.*?)\s*\(.*\)\s*$/.exec(name)?.[1] || name);
</script>

<header class="crow hdr">
  <div class="brand">
    <h1 class="wordmark">{short}</h1>
    {#if onabout}
      <button
        type="button"
        class="cbtn about"
        aria-label={t('about.open', { name: short })}
        aria-haspopup="dialog"
        onclick={onabout}
        data-testid="about-open"><Icon name="info" size={20} stroke={1.6} /></button
      >
    {/if}
  </div>
  <div class="lang"><LangSelect /></div>
  <p class="crow__aside">
    {#if offline}
      <span class="dot is-off" aria-hidden="true"></span>
      <span>{t('offline.badge')}</span>
      <span aria-hidden="true">·</span>
    {:else if paused !== null}
      <span class="dot dot--live" class:is-paused={paused || closed} aria-hidden="true"></span>
      <span data-testid="open-pill"
        >{paused ? t('menu.pausedPill') : closed ? t('closed.pill') : t('menu.open')}</span
      >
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
  .brand {
    display: flex;
    align-items: center;
    gap: 2px;
    min-width: 0;
  }
  h1 {
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .lang {
    margin: -8px 0 -8px auto;
    max-width: 100%;
  }
  .about {
    margin: -8px 0;
    color: var(--label);
  }
  .crow__aside {
    flex: 1 0 100%;
    flex-wrap: wrap;
    justify-content: flex-start;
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
