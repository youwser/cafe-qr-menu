<script lang="ts">
  // "72/80" under a staff note, and plain words once it is full: a note must never lose its
  // end (an allergy, say) without her noticing. Shown from half full.
  import { charLength, LIMITS } from '#lib/shared.ts';
  import { t } from '#lib/i18n/index.svelte.ts';

  let { value }: { value: string } = $props();
  const n = $derived(charLength(value));
  const full = $derived(n >= LIMITS.maxNote);
</script>

{#if n >= LIMITS.maxNote / 2}
  <p class="count" class:is-full={full} data-testid="note-count">
    {n}/{LIMITS.maxNote}{#if full}<span role="alert">&nbsp;· {t('staff.noteFull')}</span>{/if}
  </p>
{/if}

<style>
  .count {
    margin-top: 6px;
    font-size: 0.875rem;
    line-height: 1.4;
    color: var(--ink2);
  }
  .is-full {
    color: var(--accent);
    font-weight: 600;
  }
</style>
