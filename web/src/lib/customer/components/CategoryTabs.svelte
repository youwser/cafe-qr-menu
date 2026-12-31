<script lang="ts">
  // Sticky text tabs with a short bar under the active one that slides from tab to tab
  // (240 ms ease-out; instant at first paint and under reduced motion). Roasted brown:
  // red is kept for next-step buttons. The page tells us which section is in view
  // (scroll-spy); tapping a tab scrolls to its section.
  // Horizontal scroll affordance (Q5): the strip fades out at an edge where more tabs
  // wait (data-more-start / data-more-end drive the mask), the next tab is left partly
  // visible, and the active tab is always scrolled fully into view.
  import { untrack } from 'svelte';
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

  // computers only: a phone never downloads the buttons
  const arrows = matchMedia('(hover: hover) and (pointer: fine)').matches
    ? import('./ScrollArrows.svelte').catch(() => null)
    : null;
  let nav = $state<HTMLElement>();
  let moreStart = $state(false);
  let moreEnd = $state(false);
  let ind = $state<number | null>(null);
  let indReady = $state(false);
  const IND_W = 18;

  function placeInd() {
    const el = active ? nav?.querySelector<HTMLElement>(`[data-cat="${active}"]`) : null;
    ind = el ? el.offsetLeft + (el.offsetWidth - IND_W) / 2 : null;
  }
  // after the first placement, measure in the next frame (never in the tap's own frame)
  let indRaf = 0;
  function placeIndSoon() {
    if (untrack(() => ind) === null) return placeInd();
    cancelAnimationFrame(indRaf);
    indRaf = requestAnimationFrame(placeInd);
  }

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
    placeIndSoon();
  });

  $effect(() => {
    if (!nav) return;
    void cats.length;
    edges();
    placeInd();
    const ro = new ResizeObserver(() => {
      edges();
      placeIndSoon();
    });
    ro.observe(nav);
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => (indReady = true)));
    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(indRaf);
    };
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
      {#if ind !== null}
        <span
          class="ind"
          class:is-ready={indReady}
          aria-hidden="true"
          data-testid="cat-ind"
          style:transform="translateX({ind}px)"
        ></span>
      {/if}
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
    {#await arrows then m}{#if m}<m.default strip={nav} />{/if}{/await}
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
    position: relative;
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
  /* room under the label for the sliding bar */
  a::after {
    content: '';
    width: 5px;
    height: 5px;
  }
  a[aria-current='true'] {
    color: var(--ink);
    font-weight: 600;
  }
  .ind {
    position: absolute;
    left: 0;
    bottom: 4px;
    width: 18px;
    height: 3px;
    border-radius: var(--pill);
    background: var(--ink);
    pointer-events: none;
  }
  .ind.is-ready {
    transition: transform 240ms ease-out;
  }
</style>
