<script lang="ts">
  import { t } from '#lib/i18n/index.svelte.ts';
  import type { OrderStatus } from '#lib/status.ts';

  let { status }: { status: OrderStatus } = $props();

  const STEPS = ['received', 'preparing', 'ready'] as const;
  const idx = $derived(status === 'collected' ? STEPS.length : STEPS.indexOf(status as never));
</script>

<ol
  class="track"
  class:is-ready={status === 'ready'}
  aria-label={t('order.track')}
  data-testid="tracker"
>
  {#each STEPS as s, i (s)}
    <li
      class:is-done={i < idx}
      class:is-cur={i === idx}
      aria-current={i === idx ? 'step' : undefined}
      data-step={s}
    >
      {t(`status.${s}`)}
    </li>
  {/each}
</ol>

<style>
  .track {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    margin-top: 28px;
  }
  li {
    position: relative;
    padding-top: 28px;
    font-size: 15px;
    line-height: 1.3;
    color: var(--ink2);
    text-align: center;
  }
  li::before {
    content: '';
    position: absolute;
    z-index: 1;
    top: 6px;
    left: 50%;
    width: 12px;
    height: 12px;
    transform: translateX(-50%);
    border-radius: 50%;
    border: 1px solid var(--muted-icon);
    background: var(--bg);
  }
  li::after {
    content: '';
    position: absolute;
    top: 12px;
    left: -50%;
    width: 100%;
    height: 1px;
    background: var(--line);
  }
  li:first-child::after {
    display: none;
  }
  .is-done,
  .is-cur {
    color: var(--ink);
  }
  .is-done::before {
    background: var(--ink);
    border-color: var(--ink);
  }
  .is-done::after,
  .is-cur::after {
    background: var(--ink);
  }
  .is-cur {
    font-weight: 600;
  }
  .is-cur::before {
    top: 4px;
    width: 16px;
    height: 16px;
    background: var(--accent);
    border-color: var(--accent);
  }
  /* Ready: line and dots turn moss green (the only green in the app) */
  .is-ready .is-done::before,
  .is-ready .is-cur::before {
    background: var(--moss);
    border-color: var(--moss);
  }
  .is-ready .is-done::after,
  .is-ready .is-cur::after {
    background: var(--moss);
  }
  .is-ready .is-cur {
    color: var(--moss);
  }
</style>
