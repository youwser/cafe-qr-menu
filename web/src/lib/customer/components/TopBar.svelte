<script lang="ts">
  import Icon from './Icon.svelte';

  let { title, backHref, backLabel }: { title: string; backHref?: string; backLabel?: string } =
    $props();
</script>

<div class="topbar">
  {#if backHref}
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass resolve()d paths -->
    <a class="back" href={backHref} data-testid="back"><Icon name="back" size={20} />{backLabel}</a>
  {:else}
    <span class="side"></span>
  {/if}
  <h1>{title}</h1>
  <span class="side"></span>
</div>

<style>
  .topbar {
    position: sticky;
    top: 0;
    z-index: 5;
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 56px;
    padding: 6px 12px 6px 8px;
    border-bottom: 1px solid var(--line);
    background: var(--bg);
  }
  h1 {
    flex: 1;
    text-align: center;
    font-size: 17px;
    font-weight: 500;
  }
  .back,
  .side {
    min-width: 84px;
  }
  .back {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 44px;
    padding: 0 8px;
    font-weight: 500;
    text-decoration: none;
  }
</style>
