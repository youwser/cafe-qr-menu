<script lang="ts">
  // The "Added …" toast, docked on top of a bottom bar (cart bar / pay bar), inside that
  // bar (Q6). It never floats over the menu rows: the bar grows upwards for a moment and
  // the page keeps the row just tapped above it. Screen readers get the live region.
  // Leaving: a 150 ms fade (20 % under the 190 ms entrance) that takes no taps; a toast
  // replaced by the next one just swaps.
  import { onMount } from 'svelte';
  import { toastOut } from '#lib/motion.ts';
  import { live } from '../live.svelte.ts';

  // not an $effect: dock() reads and writes live.docks
  onMount(() => live.dock());
</script>

{#if live.toast}
  {@const toast = live.toast}
  <!-- the text is announced by the live region; a toast with an action (Undo) is
       reachable like any other control -->
  <div
    class="dtoast"
    aria-hidden={toast.action ? undefined : 'true'}
    data-testid="toast"
    out:toastOut={{ handoff: !!live.toast }}
  >
    {#key toast.id}
      <span class="dtoast__t" class:has-action={!!toast.action}
        >{toast.text}{#if toast.action}<button
            type="button"
            class="dtoast__act"
            onclick={() => {
              const run = toast.action!.run;
              live.hideToast();
              run();
            }}>{toast.action.label}</button
          >{/if}</span
      >
    {/key}
  </div>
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
    font-size: 0.9375rem;
    line-height: 1.35;
    overflow-wrap: anywhere;
    animation: dtoast-in 0.19s ease-out;
  }
  .dtoast__t.has-action {
    gap: 12px;
    padding: 4px 4px 4px 18px;
    min-height: 56px;
  }
  .dtoast__act {
    flex: none;
    min-width: 72px;
    min-height: 48px;
    padding: 0 16px;
    border-radius: var(--pill);
    background: var(--surface);
    color: var(--ink);
    font-weight: 600;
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
