<script lang="ts">
  // Accessible on/off switch (role="switch"). Big touch target, no hover-only states.
  let {
    checked,
    label,
    onLabel,
    offLabel,
    onchange,
    testid,
    disabled = false
  }: {
    checked: boolean;
    label: string;
    onLabel: string;
    offLabel: string;
    onchange: (next: boolean) => void;
    testid?: string;
    disabled?: boolean;
  } = $props();
</script>

<button
  type="button"
  class="switch"
  role="switch"
  aria-checked={checked}
  aria-label={label}
  data-testid={testid}
  {disabled}
  onclick={() => onchange(!checked)}
>
  <span class="switch__lbl">{checked ? onLabel : offLabel}</span>
  <span class="switch__track" aria-hidden="true"></span>
</button>

<style>
  .switch {
    display: flex;
    align-items: center;
    gap: 12px;
    min-height: 52px;
    padding: 0 8px;
    font-size: 15px;
  }
  .switch__lbl {
    min-width: 72px;
    text-align: right;
    color: var(--ink2);
  }
  .switch__track {
    width: 52px;
    height: 30px;
    border-radius: 15px;
    border: 1px solid var(--ink);
    background: var(--ink);
    position: relative;
    flex: none;
    transition: background 0.15s;
  }
  .switch__track::after {
    content: '';
    position: absolute;
    top: 2px;
    left: 24px;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    background: #fff;
    transition: left 0.15s;
  }
  .switch[aria-checked='false'] .switch__track {
    background: var(--beige);
    border-color: var(--line);
  }
  .switch[aria-checked='false'] .switch__track::after {
    left: 2px;
    border: 1px solid var(--line);
  }
  .switch[aria-checked='false'] .switch__lbl {
    color: var(--accent);
    font-weight: 500;
  }
  @media (prefers-reduced-motion: reduce) {
    .switch__track,
    .switch__track::after {
      transition: none;
    }
  }
</style>
