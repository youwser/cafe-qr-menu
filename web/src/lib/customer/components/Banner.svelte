<script lang="ts">
  // Inline notice. tone="info" (ordering paused): soft caramel card. tone="warn"
  // (checkout problems): blush card with the deep red, the one place red is used.
  // role=alert only for problems that appear after an action; static notices use
  // role=status.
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
  <!-- ordering paused: a plain pause sign (a turning clock hand read as a Back arrow) -->
  <span class="banner__ic" data-icon={icon}><Icon name={icon} size={24} /></span>
  <div class="banner__txt">
    {#if title}<b>{title}</b>{/if}
    {#if children}<div class="banner__body">{@render children()}</div>{/if}
  </div>
</div>

<style>
  .banner {
    display: flex;
    gap: 14px;
    align-items: flex-start;
    padding: 18px 20px;
    border-radius: 24px;
    font-size: 0.875rem;
    line-height: 1.5;
  }
  .banner:focus {
    outline: none;
  }
  .banner__ic {
    flex: none;
    margin-top: 1px;
  }
  .banner--info {
    background: var(--caramel);
    animation: drift 3.6s ease-in-out infinite;
  }
  .banner--info .banner__ic {
    color: var(--stroke);
  }
  .banner--warn {
    background: var(--blush);
  }
  .banner--warn .banner__ic,
  .banner--warn b {
    color: var(--accent);
  }
  .banner__txt {
    flex: 1;
    min-width: 0;
  }
  b {
    display: block;
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .banner__body {
    margin-top: 3px;
    color: var(--ink2);
  }
  .banner--warn .banner__body {
    color: var(--ink);
  }
  b + .banner__body {
    margin-top: 3px;
  }
  @keyframes drift {
    0%,
    100% {
      transform: translateY(0);
    }
    50% {
      transform: translateY(-2px);
    }
  }
</style>
