<script lang="ts">
  // Top row of inner customer pages: round back button left, quiet context right.
  import Icon from './Icon.svelte';
  import LangSelect from './LangSelect.svelte';

  let { backHref, backLabel, aside }: { backHref: string; backLabel: string; aside?: string } =
    $props();
</script>

<div class="crow crow--back">
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass resolve()d paths -->
  <a class="cbtn" href={backHref} aria-label={backLabel} data-testid="back"
    ><Icon name="back" size={18} stroke={1.8} /></a
  >
  <span class="right">
    {#if aside}<span class="crow__aside">{aside}</span>{/if}
    <LangSelect />
  </span>
</div>

<style>
  .crow {
    flex-wrap: wrap;
  }
  .right {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: flex-end;
    gap: 8px 12px;
    min-width: 0;
    margin-left: auto;
  }
  /* zoomed text: what you came to do matters more than the reminder */
  @media (max-width: 300px) {
    .crow__aside {
      display: none;
    }
  }
</style>
