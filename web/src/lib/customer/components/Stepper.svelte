<script lang="ts">
  // − n + in an outlined pill (item page footer, cart lines).
  import Icon from './Icon.svelte';

  let {
    value,
    min = 1,
    max,
    label,
    lessLabel,
    moreLabel,
    onchange,
    testid,
    size = 'lg'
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
    /** lg: 56px (item page footer), sm: 44px (cart lines) */
    size?: 'lg' | 'sm';
  } = $props();
</script>

<div class="qstep qstep--{size}" role="group" aria-label={label} data-testid={testid}>
  <button
    type="button"
    aria-label={lessLabel}
    disabled={value <= min}
    onclick={() => onchange(-1)}
    data-testid={testid ? `${testid}-less` : undefined}
    ><Icon name="minus" size={size === 'lg' ? 16 : 14} stroke={1.8} /></button
  >
  <output aria-live="polite">{value}</output>
  <button
    type="button"
    aria-label={moreLabel}
    disabled={value >= max}
    onclick={() => onchange(1)}
    data-testid={testid ? `${testid}-more` : undefined}
    ><Icon name="plus" size={size === 'lg' ? 16 : 14} stroke={1.8} /></button
  >
</div>

<style>
  .qstep {
    flex: none;
    display: flex;
    align-items: center;
    height: 56px;
    border: 1px solid var(--control-2);
    border-radius: var(--pill);
  }
  .qstep--sm {
    height: 44px;
  }
  button {
    width: 46px;
    height: 100%;
    display: grid;
    place-items: center;
    border-radius: var(--pill);
    color: var(--ink);
  }
  .qstep--sm button {
    width: 44px;
  }
  button:disabled {
    color: var(--muted-icon);
    cursor: not-allowed;
  }
  output {
    min-width: 16px;
    text-align: center;
    font-size: 1rem;
    font-weight: 600;
  }
  .qstep--sm output {
    font-size: 0.9375rem;
  }
</style>
