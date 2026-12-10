<script lang="ts">
  // Sticky text tabs with a small dot under the active one. The page tells us which
  // section is in view (scroll-spy); tapping a tab scrolls to its section.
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
        }}><span class="lbl" data-label={c.label}>{c.label}</span></a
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
    gap: 28px;
    margin-top: 12px;
    padding: 12px var(--gutter) 4px;
    overflow-x: auto;
    scrollbar-width: none;
    background: var(--bg);
  }
  .cats::-webkit-scrollbar {
    display: none;
  }
  a {
    flex: none;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    padding-top: 4px;
    font-size: 15px;
    line-height: 1.4;
    white-space: nowrap;
    color: var(--ink2);
    text-decoration: none;
  }
  /* reserve the bold width so the strip does not shift when the active tab changes */
  .lbl::before {
    content: attr(data-label);
    display: block;
    height: 0;
    overflow: hidden;
    visibility: hidden;
    font-weight: 600;
  }
  a::after {
    content: '';
    width: 5px;
    height: 5px;
    border-radius: 50%;
  }
  a[aria-current='true'] {
    color: var(--ink);
    font-weight: 600;
  }
  a[aria-current='true']::after {
    background: var(--accent);
  }
</style>
