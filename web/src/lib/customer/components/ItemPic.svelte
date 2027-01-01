<script lang="ts">
  // An item's picture when the owner has added one (menu_items.image_url), else its line
  // drawing. A picture that fails to load (404, offline, bad file) swaps to the drawing
  // too, so a customer never sees a broken-image icon. The caller sizes the box (fixed
  // width and height: nothing moves when a picture arrives or fails).
  import ProductIcon from './ProductIcon.svelte';

  let {
    src,
    icon,
    eager = false
  }: {
    src: string | null | undefined;
    icon: string;
    /** Above the fold (featured card, options page): load at once. Else lazy. */
    eager?: boolean;
  } = $props();

  let failed = $state<string | null>(null);
  // https (the database enforces it too), or the demo's own pictures; else the drawing
  const url = $derived(
    src && /^(https:\/\/|data:image\/jpeg;)/.test(src) && failed !== src ? src : null
  );

  /** Already failed before the handler was attached (cached 404): fall back too. */
  function check(img: HTMLImageElement) {
    if (img.complete && img.naturalWidth === 0) failed = img.getAttribute('src');
  }
</script>

{#if url}
  <img
    class="ipic"
    src={url}
    alt=""
    loading={eager ? 'eager' : 'lazy'}
    decoding="async"
    fetchpriority={eager ? 'high' : 'low'}
    onerror={() => (failed = url)}
    {@attach check}
  />
{:else}
  <ProductIcon name={icon} />
{/if}

<style>
  .ipic {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    border-radius: inherit;
  }
</style>
