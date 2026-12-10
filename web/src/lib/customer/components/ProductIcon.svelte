<script lang="ts">
  // One product line drawing (see icons.ts). menu_items.icon picks it.
  import { ICONS, iconName } from '../icons.ts';

  let { name }: { name: string } = $props();
  const shown = $derived(iconName(name));
</script>

<svg
  class="picon"
  viewBox="0 0 48 48"
  fill="none"
  stroke="currentColor"
  stroke-width="1.3"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
  data-icon={shown}
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- constant icon markup (icons.ts) -->
  {@html ICONS[shown]}
</svg>

<style>
  .picon {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
