<script lang="ts">
  // Received → Being made → Ready: dots joined by a line; the stretch the order is on
  // now flows gently (a translated stripe, so it stays on the compositor).
  import { t } from '#lib/i18n/index.svelte.ts';
  import type { OrderStatus } from '#lib/status.ts';

  let { status }: { status: OrderStatus } = $props();

  const STEPS = ['received', 'preparing', 'ready'] as const;
  const idx = $derived(status === 'collected' ? STEPS.length : STEPS.indexOf(status as never));
</script>

<div class="track" data-testid="tracker">
  <div class="rail" aria-hidden="true">
    {#each STEPS as s, i (s)}
      <span class="d" class:is-done={i < idx} class:is-cur={i === idx}></span>
      {#if i < STEPS.length - 1}
        <span class="seg" class:is-done={i < idx} class:is-flow={i === idx}></span>
      {/if}
    {/each}
  </div>
  <ol aria-label={t('order.track')}>
    {#each STEPS as s, i (s)}
      <li class:is-cur={i === idx} aria-current={i === idx ? 'step' : undefined} data-step={s}>
        {t(`track.${s}`)}
      </li>
    {/each}
  </ol>
</div>

<style>
  .track {
    margin-top: 44px;
    container-type: inline-size;
  }
  .rail {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 48px;
  }
  .d {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    border: 1.5px solid var(--control);
  }
  .d.is-done {
    border: 0;
    background: var(--ink);
  }
  .d.is-cur {
    width: 14px;
    height: 14px;
    border: 0;
    background: var(--ink);
    box-shadow: 0 0 0 5px var(--line);
  }
  .seg {
    position: relative;
    flex: 1;
    height: 2px;
    overflow: hidden;
    background: var(--line);
  }
  .seg.is-done {
    background: var(--ink);
  }
  .seg.is-flow::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: -32px;
    right: 0;
    background: repeating-linear-gradient(90deg, var(--ink) 0 16px, var(--control) 16px 32px);
    animation: flow 1.4s linear infinite;
  }
  @keyframes flow {
    to {
      transform: translateX(32px);
    }
  }
  ol {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    margin: 12px var(--gutter) 0;
    font-size: 0.8125rem;
    color: var(--ink2);
  }
  li:first-child {
    text-align: left;
  }
  li:nth-child(2) {
    text-align: center;
  }
  li:last-child {
    text-align: right;
  }
  li.is-cur {
    color: var(--ink);
    font-weight: 600;
  }
  /* no room for three words in a row (large text): one step per line, its own mark */
  @container (max-width: 15rem) {
    .rail {
      display: none;
    }
    ol {
      grid-template-columns: minmax(0, 1fr);
      gap: 6px;
      margin: 0;
    }
    li,
    li:first-child,
    li:nth-child(2),
    li:last-child {
      text-align: center;
    }
    li.is-cur::before {
      content: '● ';
    }
  }
</style>
