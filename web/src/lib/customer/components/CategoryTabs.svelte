<script lang="ts">
  // Sticky category tabs. The page tells us which section is in view (scroll-spy);
  // tapping a tab scrolls to its section.
  import { t } from '#lib/i18n/index.svelte.ts';

  let {
    cats,
    active,
    onpick
  }: {
    cats: { id: string; label: string }[];
    active: string | null;
    onpick: (id: string) => void;
  } = $props();

  let nav = $state<HTMLElement>();

  // keep the active tab visible inside the horizontal strip
  $effect(() => {
    const a = active;
    const el = a ? nav?.querySelector<HTMLElement>(`[data-cat="${a}"]`) : null;
    if (!nav || !el) return;
    const l = el.offsetLeft - 24;
    const r = el.offsetLeft + el.offsetWidth + 24;
    if (l < nav.scrollLeft) nav.scrollLeft = l;
    else if (r > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = r - nav.clientWidth;
  });
</script>

{#if cats.length}
  <nav class="cats" aria-label={t('menu.categories')} bind:this={nav} data-testid="cat-tabs">
    {#each cats as c (c.id)}
      <a
        href={`#sec-${c.id}`}
        data-cat={c.id}
        aria-current={active === c.id ? 'true' : undefined}
        onclick={(e) => {
          e.preventDefault();
          onpick(c.id);
        }}>{c.label}</a
      >
    {/each}
  </nav>
{/if}

<style>
  .cats {
    position: sticky;
    top: 0;
    z-index: 5;
    display: flex;
    overflow-x: auto;
    scrollbar-width: none;
    padding: 0 8px;
    background: var(--bg);
    border-top: 1px solid var(--line);
    border-bottom: 1px solid var(--line);
  }
  .cats::-webkit-scrollbar {
    display: none;
  }
  a {
    flex: none;
    display: flex;
    align-items: center;
    min-height: 52px;
    padding: 0 12px;
    margin-bottom: -1px;
    font-size: 15px;
    white-space: nowrap;
    color: var(--ink2);
    text-decoration: none;
    border-bottom: 2px solid transparent;
  }
  a[aria-current='true'] {
    color: var(--ink);
    font-weight: 500;
    border-bottom-color: var(--ink);
  }
</style>
