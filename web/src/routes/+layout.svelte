<script lang="ts" module>
  import { resolve } from '$app/paths';
  import { menuStore } from '#lib/customer/menu.svelte.ts';

  // Opening the menu (after a QR scan): start fetching it as soon as the app starts,
  // while SvelteKit is still downloading the page's own code. On slow mobile data this
  // removes two round trips before the menu shows. Staff pages never trigger it (the
  // store lives in a chunk this layout already loads, so they download nothing extra).
  if (typeof window !== 'undefined' && location.pathname === resolve('/(customer)')) {
    void menuStore.ensureFresh();
    // Start the text fonts now too, in parallel with the menu fetch, so the menu usually
    // paints in its final font: rows then never re-wrap (and shift) when the font swaps in.
    // Same self-hosted files the CSS uses (no extra requests); failures are harmless.
    for (const f of ['16px "Noto Sans"', '500 16px "Zen Kaku Gothic New"']) {
      document.fonts?.load(f).catch(() => {});
    }
  }
</script>

<script lang="ts">
  import '../app.css';
  let { children } = $props();
  document.getElementById('boot')?.remove(); // app.html's "Loading…"
</script>

{@render children()}
