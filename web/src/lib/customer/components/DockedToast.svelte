<script lang="ts">
  // The "Added …" toast, docked on top of a bottom bar (cart bar / pay bar), inside that
  // bar (Q6). It never floats over the menu rows: the bar grows upwards for a moment and
  // the page keeps the row just tapped above it. Screen readers get the live region.
  import { onMount } from 'svelte';
  import { live } from '../live.svelte.ts';

  // not an $effect: dock() reads and writes live.docks
  onMount(() => live.dock());
</script>

{#if live.toast}
  {#key live.toast.id}
    <div class="dtoast" aria-hidden="true" data-testid="toast">
      <span class="dtoast__t">{live.toast.text}</span>
    </div>
  {/key}
{/if}

<style>
  .dtoast {
    display: flex;
    justify-content: center;
    padding-bottom: 8px;
  }
  .dtoast__t {
    max-width: 100%;
    min-height: 40px;
    display: flex;
    align-items: center;
    padding: 8px 18px;
    border-radius: var(--pill);
    background: var(--ink);
    color: var(--surface);
    box-shadow: var(--shadow-btn);
    font-size: 15px;
    line-height: 1.35;
    overflow-wrap: anywhere;
    animation: dtoast-in 0.18s ease-out;
  }
  @keyframes dtoast-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .dtoast__t {
      animation: none;
    }
  }
</style>
