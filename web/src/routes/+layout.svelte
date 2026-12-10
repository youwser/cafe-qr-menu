<script lang="ts" module>
  import { resolve } from '$app/paths';
  import { menuStore } from '#lib/customer/menu.svelte.ts';

  // Opening the menu (after a QR scan): start fetching it as soon as the app starts,
  // while SvelteKit is still downloading the page's own code. On slow mobile data this
  // removes two round trips before the menu shows. Staff pages never trigger it (the
  // store lives in a chunk this layout already loads, so they download nothing extra).
  if (typeof window !== 'undefined' && location.pathname === resolve('/(customer)')) {
    void menuStore.ensureFresh();
  }
</script>

<script lang="ts">
  import '../app.css';
  let { children } = $props();
</script>

{@render children()}
