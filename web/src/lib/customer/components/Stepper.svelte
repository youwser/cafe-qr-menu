<script lang="ts">
  import Icon from './Icon.svelte';

  let {
    value,
    min = 1,
    max,
    label,
    lessLabel,
    moreLabel,
    onchange,
    testid
  }: {
    value: number;
    min?: number;
    max: number;
    /** Group label, e.g. "Quantity of Latte". */
    label: string;
    lessLabel: string;
    moreLabel: string;
    onchange: (delta: -1 | 1) => void;
    testid?: string;
  } = $props();
</script>

<div class="stepper" role="group" aria-label={label} data-testid={testid}>
  <button
    type="button"
    aria-label={lessLabel}
    disabled={value <= min}
    onclick={() => onchange(-1)}
    data-testid={testid ? `${testid}-less` : undefined}><Icon name="minus" size={20} /></button
  >
  <output aria-live="polite">{value}</output>
  <button
    type="button"
    aria-label={moreLabel}
    disabled={value >= max}
    onclick={() => onchange(1)}
    data-testid={testid ? `${testid}-more` : undefined}><Icon name="plus" size={20} /></button
  >
</div>
