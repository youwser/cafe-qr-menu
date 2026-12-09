<script lang="ts">
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from './Icon.svelte';

  let { name, paused = null }: { name: string; paused?: boolean | null } = $props();
  // "Kopi Kinari (placeholder)" -> main name + small suffix
  const parts = $derived(/^(.*?)\s*(\(.*\))\s*$/.exec(name));
</script>

<header class="hdr">
  <span class="logo"><Icon name="bag" size={22} /></span>
  <div class="txt">
    <h1 class="brand">{parts ? parts[1] : name}</h1>
    <p class="sub">{parts ? `${parts[2]} · ` : ''}{t('app.takeaway')}</p>
  </div>
  {#if paused !== null}
    <span class="state" class:is-paused={paused} data-testid="open-pill"
      >{paused ? t('menu.pausedPill') : t('menu.open')}</span
    >
  {/if}
</header>

<style>
  .hdr {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 20px 20px 16px;
  }
  .logo {
    flex: none;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border-radius: var(--r);
    background: var(--beige);
    color: var(--ink2);
  }
  .txt {
    flex: 1;
    min-width: 0;
  }
  .brand {
    font-size: 22px;
    font-weight: 500;
    letter-spacing: 0.04em;
    line-height: 1.2;
  }
  .sub {
    font-size: 13px;
    color: var(--muted);
  }
  .state {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px;
    border: 1px solid var(--line);
    border-radius: 999px;
    background: var(--surface);
    font-size: 13px;
    font-weight: 500;
  }
  .state::before {
    content: '';
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ink);
  }
  .state.is-paused {
    border-color: var(--accent);
    color: var(--accent);
  }
  .state.is-paused::before {
    background: var(--accent);
  }
</style>
