<script lang="ts" module>
  // Product line drawings from the prototype (48px grid). menu_items.icon picks one;
  // unknown names fall back to the cup. Constant markup only.
  const ICONS: Record<string, string> = {
    cup: '<path d="M12 20h20v9a8 8 0 0 1-8 8h-4a8 8 0 0 1-8-8z"/><path d="M32 23h2.5a4 4 0 0 1 0 8H32"/><path d="M9 41h26"/><path d="M18 9c-2 2.5 2 4 0 7M25 9c-2 2.5 2 4 0 7"/>',
    shot: '<path d="M16 22h14v6a7 7 0 0 1-7 7h0a7 7 0 0 1-7-7z"/><path d="M30 24h2a3 3 0 0 1 0 6h-2"/><path d="M12 39h24"/>',
    glass:
      '<path d="M14 13h20l-3 27H17z"/><path d="M19 21h6v6h-6zM24 28h5v5h-5z"/><path d="M27 5l-2 12"/>',
    leaf: '<path d="M9 23h30c0 9-6.5 14-15 14S9 32 9 23z"/><path d="M18 37v3h12v-3"/><path d="M24 18c-4-3-3-9 3-11 1.5 5-.5 9-3 11zM24 18c0-3 1-6 3-11"/>',
    lemon:
      '<path d="M13 13h18l-2.5 27h-13z"/><circle cx="32" cy="13" r="6"/><path d="M32 7v12M26 13h12"/>',
    pot: '<path d="M10 22h24v8a10 10 0 0 1-10 10h-4a10 10 0 0 1-10-10z"/><path d="M34 25c4 0 6 2 6 4s-2 4-6 4"/><path d="M18 22v-3h8v3M22 16v3"/>',
    layers: '<path d="M14 9h20l-3 31H17z"/><path d="M15.5 22h17M16.5 31h15"/>',
    croissant:
      '<path d="M6 30c4-11 12-16 18-16s14 5 18 16c-4 2-8 0-10-3-2 4-5 6-8 6s-6-2-8-6c-2 3-6 5-10 3z"/><path d="M16 27c2-6 5-10 8-11M32 27c-2-6-5-10-8-11"/>',
    loaf: '<path d="M8 23a8 8 0 0 1 8-8h16a8 8 0 0 1 8 8v15H8z"/><path d="M20 15v23M28 15v23"/>',
    toast:
      '<path d="M12 39V22a7 7 0 0 1 5-13h14a7 7 0 0 1 5 13v17z"/><path d="M17 27c3-2 5 2 7 0s5-2 7 0"/>',
    puff: '<path d="M7 33c0-9 8-16 17-16s17 7 17 16z"/><path d="M10 25l3 2 2-3 3 2 2-3 3 2 2-3 3 2 2-3 3 2 2-3 3 2"/>',
    cookie:
      '<circle cx="24" cy="24" r="14"/><path d="M19 18v.01M28 20v.01M21 28v.01M29 29v.01M24 23v.01"/>',
    cake: '<path d="M8 34l30-14v14z"/><path d="M8 34v5h30v-5"/><path d="M14 31c3 1 6-1 9 0"/>',
    bottle: '<path d="M20 6h8v6l3 4v25H17V16l3-4z"/><path d="M17 24h14v9H17z"/>',
    egg: '<path d="M24 9c6 0 11 9 11 17a11 11 0 0 1-22 0c0-8 5-17 11-17z"/><path d="M10 40h28"/>'
  };
</script>

<script lang="ts">
  let { name }: { name: string } = $props();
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
>
  <!-- eslint-disable-next-line svelte/no-at-html-tags -- constant icon markup above -->
  {@html ICONS[name] ?? ICONS.cup}
</svg>

<style>
  .picon {
    display: block;
    width: 100%;
    height: 100%;
  }
</style>
