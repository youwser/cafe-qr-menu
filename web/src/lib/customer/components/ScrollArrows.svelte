<script lang="ts">
  // Previous / next buttons over a sideways strip, for a mouse only: on a phone the strip is
  // swiped and these never show. Keyboard users tab through the strip itself, so the buttons
  // are kept out of the tab order. The parent must be `position: relative`.
  import Icon from './Icon.svelte';

  let { strip }: { strip: HTMLElement | undefined } = $props();
  let before = $state(false);
  let after = $state(false);

  $effect(() => {
    const el = strip;
    if (!el) return;
    const look = () => {
      before = el.scrollLeft > 2;
      after = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    };
    look();
    const ro = new ResizeObserver(look);
    ro.observe(el);
    el.addEventListener('scroll', look, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', look);
    };
  });

  function go(dir: -1 | 1) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    strip?.scrollBy({
      left: dir * strip.clientWidth * 0.7,
      behavior: reduce ? 'auto' : 'smooth'
    });
  }
</script>

{#if before}
  <button
    type="button"
    class="arrow"
    tabindex="-1"
    aria-hidden="true"
    data-testid="scroll-prev"
    onclick={() => go(-1)}><Icon name="back" size={18} stroke={1.8} /></button
  >
{/if}
{#if after}
  <button
    type="button"
    class="arrow arrow--next"
    tabindex="-1"
    aria-hidden="true"
    data-testid="scroll-next"
    onclick={() => go(1)}><Icon name="back" size={18} stroke={1.8} /></button
  >
{/if}

<style>
  .arrow {
    position: absolute;
    top: 50%;
    left: 4px;
    z-index: 2;
    width: 44px;
    height: 44px;
    margin-top: -22px;
    display: grid;
    place-items: center;
    border: 1px solid var(--control);
    border-radius: 50%;
    background: var(--surface);
    color: var(--ink);
  }
  .arrow--next {
    left: auto;
    right: 4px;
    transform: scaleX(-1);
  }
</style>
