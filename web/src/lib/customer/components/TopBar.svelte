<script lang="ts">
  // Top row of inner customer pages: round back button left, quiet context right.
  import Icon from './Icon.svelte';

  let { backHref, backLabel, aside }: { backHref: string; backLabel: string; aside?: string } =
    $props();
</script>

<div class="crow crow--back">
  <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- callers pass resolve()d paths -->
  <a class="cbtn" href={backHref} aria-label={backLabel} data-testid="back"
    ><Icon name="back" size={18} stroke={1.8} /></a
  >
  {#if aside}<span class="crow__aside">{aside}</span>{/if}
</div>
