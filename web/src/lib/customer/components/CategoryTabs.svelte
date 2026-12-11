<script lang="ts">
  // Sticky text tabs with a small dot under the active one. The page tells us which
  // section is in view (scroll-spy); tapping a tab scrolls to its section.
  // Horizontal scroll affordance (Q5): the strip fades out at an edge where more tabs
  // wait (data-more-start / data-more-end drive the mask), the next tab is left partly
  // visible, and the active tab is always scrolled fully into view.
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
  let moreStart = $state(false);
  let moreEnd = $state(false);

  function edges() {
    if (!nav) return;
    moreStart = nav.scrollLeft > 2;
    moreEnd = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2;
  }

  // keep the active tab fully visible inside the horizontal strip (past the faded edge)
  $effect(() => {
    const a = active;
    const el = a ? nav?.querySelector<HTMLElement>(`[data-cat="${a}"]`) : null;
    if (!nav || !el) return;
    const n = nav.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const pad = 40;
    if (r.left < n.left + pad) nav.scrollLeft -= n.left + pad - r.left;
    else if (r.right > n.right - pad) nav.scrollLeft += r.right - (n.right - pad);
    edges();
  });

  $effect(() => {
    if (!nav) return;
    void cats.length;
    edges();
    const ro = new ResizeObserver(edges);
    ro.observe(nav);
    return () => ro.disconnect();
  });
</script>

{#if cats.length}
  <div class="catbar">
    <nav
      class="cats"
      aria-label={t('menu.categories')}
      bind:this={nav}
      onscroll={edges}
      data-more-start={moreStart ? 'true' : 'false'}
      data-more-end={moreEnd ? 'true' : 'false'}
      data-testid="cat-tabs"
    >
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
  </div>
{/if}

<style>
  .catbar {
    position: sticky;
    top: 0;
    z-index: 5;
    margin-top: 12px;
    background: var(--bg);
  }
  .cats {
    display: flex;
    gap: 28px;
    padding: 12px var(--gutter) 4px;
    overflow-x: auto;
    scrollbar-width: none;
    /* the edge fade: only the tabs fade, the sticky bar behind them stays solid */
    --fade-l: 0px;
    --fade-r: 0px;
    mask-image: linear-gradient(
      to right,
      transparent,
      #000 var(--fade-l),
      #000 calc(100% - var(--fade-r)),
      transparent
    );
  }
  .cats[data-more-start='true'] {
    --fade-l: 36px;
  }
  .cats[data-more-end='true'] {
    --fade-r: 48px;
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
    font-size: 0.9375rem;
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
