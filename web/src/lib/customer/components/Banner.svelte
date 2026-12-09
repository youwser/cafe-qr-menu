<script lang="ts">
  // Inline notice (paused ordering, checkout problems). role=alert only for problems
  // that appear after an action; static notices use role=status.
  import type { Snippet } from 'svelte';
  import Icon, { type IconName } from './Icon.svelte';

  let {
    icon = 'alert',
    tone = 'warn',
    title,
    alert = false,
    testid,
    children
  }: {
    icon?: IconName;
    tone?: 'warn' | 'info';
    title?: string;
    alert?: boolean;
    testid?: string;
    children?: Snippet;
  } = $props();
</script>

<div
  class="banner banner--{tone}"
  role={alert ? 'alert' : 'status'}
  data-testid={testid}
  tabindex="-1"
>
  <Icon name={icon} />
  <div class="banner__txt">
    {#if title}<b>{title}</b>{/if}
    {#if children}<div>{@render children()}</div>{/if}
  </div>
</div>

<style>
  .banner {
    display: flex;
    gap: 12px;
    align-items: flex-start;
    padding: 14px 16px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
    font-size: 15px;
  }
  .banner:focus {
    outline: none;
  }
  .banner--warn {
    border-color: var(--accent);
    color: var(--accent);
  }
  .banner__txt {
    flex: 1;
    min-width: 0;
  }
  b {
    display: block;
    font-weight: 600;
  }
  .banner--warn .banner__txt div {
    color: var(--ink);
  }
</style>
