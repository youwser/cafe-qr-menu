<script lang="ts">
  // Accessible on/off switch (role="switch"). The state word is part of the button,
  // so the whole row of text + track is one big touch target.
  // size "item": brown track (menu item availability); off shows a "Sold out" pill.
  // size "big": moss track (online ordering); on shows a breathing dot, off is spoken only
  // (the panel around it says "Paused").
  let {
    checked,
    label,
    onLabel,
    offLabel,
    onchange,
    testid,
    size = 'item',
    disabled = false
  }: {
    checked: boolean;
    label: string;
    onLabel: string;
    offLabel: string;
    onchange: (next: boolean) => void;
    testid?: string;
    size?: 'item' | 'big';
    disabled?: boolean;
  } = $props();
</script>

<button
  type="button"
  class="switch switch--{size}"
  role="switch"
  aria-checked={checked}
  aria-label={label}
  data-testid={testid}
  {disabled}
  onclick={() => onchange(!checked)}
>
  {#if checked}
    <span class="switch__on"
      >{#if size === 'big'}<span class="s-dot s-dot--live"></span>{/if}{onLabel}</span
    >
  {:else if size === 'big'}
    <span class="sr-only">{offLabel}</span>
  {:else}
    <span class="switch__off">{offLabel}</span>
  {/if}
  <span class="switch__track" aria-hidden="true"></span>
</button>

<style>
  .switch {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 16px;
    min-height: 56px;
    padding: 0 4px 0 8px;
    border-radius: var(--pill);
    font-size: 0.875rem;
    color: var(--ink2);
    flex: none;
  }
  .switch__on {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .switch--big .switch__on {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--moss-2);
  }
  .switch__off {
    display: inline-grid;
    place-items: center;
    min-height: 28px;
    padding: 0 12px;
    border-radius: var(--pill);
    background: var(--line);
    color: var(--ink);
    font-size: 0.8125rem;
    font-weight: 600;
  }
  .switch__track {
    position: relative;
    flex: none;
    width: 52px;
    height: 32px;
    border-radius: var(--pill);
    background: var(--switch-off);
    transition: background 0.2s;
  }
  .switch__track::before {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 26px;
    height: 26px;
    border-radius: 50%;
    background: var(--surface);
    box-shadow: 0 2px 6px rgba(58, 46, 38, 0.2);
    transition: transform 0.3s cubic-bezier(0.3, 1.5, 0.5, 1);
  }
  .switch[aria-checked='true'] .switch__track {
    background: var(--ink);
  }
  .switch[aria-checked='true'] .switch__track::before {
    transform: translateX(20px);
  }
  .switch--big .switch__track {
    width: 76px;
    height: 44px;
  }
  .switch--big .switch__track::before {
    top: 4px;
    left: 4px;
    width: 36px;
    height: 36px;
  }
  .switch--big[aria-checked='true'] .switch__track {
    background: var(--moss);
  }
  .switch--big[aria-checked='true'] .switch__track::before {
    transform: translateX(32px);
  }
  .switch:disabled {
    cursor: not-allowed;
    opacity: 0.6;
  }
</style>
