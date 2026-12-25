<script lang="ts">
  // Slim "1 Choose · 2 Pay · 3 Collect" progress row on the cart, payment and status
  // pages, so a first-time customer always knows where they are. Brown, not red: red is
  // kept for the one button that moves them on.
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from './Icon.svelte';

  let { current }: { current: 1 | 2 | 3 } = $props();
  const STEPS = ['steps.choose', 'steps.pay', 'steps.collect'] as const;
</script>

<ol class="steps" aria-label={t('steps.label')} data-testid="steps" data-current={current}>
  {#each STEPS as key, i (key)}
    {@const n = i + 1}
    <li
      class:is-done={n < current}
      class:is-now={n === current}
      aria-current={n === current ? 'step' : undefined}
    >
      <span class="n" aria-hidden="true"
        >{#if n < current}<Icon name="check" size={11} stroke={2.6} />{:else}{n}{/if}</span
      >
      <span class="l">{t(key)}</span>{#if n < current}<span class="sr-only">{t('steps.done')}</span
        >{/if}
    </li>
  {/each}
</ol>

<style>
  .steps {
    display: flex;
    flex-wrap: wrap; /* 200 % text on a small phone: wrap instead of scrolling sideways */
    align-items: center;
    gap: 6px 8px;
    margin: 14px var(--gutter) 0;
    font-size: 0.8125rem;
    line-height: 1.3;
    color: var(--ink2);
  }
  li {
    display: flex;
    align-items: center;
    gap: 7px;
    flex: none;
  }
  /* hairline between steps */
  li + li::before {
    content: '';
    width: 18px;
    height: 1px;
    margin-right: 1px;
    background: var(--control);
  }
  .n {
    flex: none;
    width: 1.25rem; /* grows with the text, so the number stays inside its circle */
    height: 1.25rem;
    display: grid;
    place-items: center;
    border: 1px solid var(--control);
    border-radius: 50%;
    font-size: 0.8125rem;
    font-weight: 600;
    line-height: 1;
  }
  .is-done .n {
    border-color: var(--moss);
    background: var(--moss);
    color: var(--surface);
  }
  .is-now {
    color: var(--ink);
    font-weight: 600;
  }
  .is-now .n {
    border-color: var(--ink);
    background: var(--ink);
    color: var(--surface);
  }
  /* very narrow for the text size: one row of numbers, only the current step named, so
     the page heading stays clear of the pinned Pay bar */
  @media (max-width: 12rem) {
    .steps {
      gap: 4px;
    }
    li {
      gap: 5px;
    }
    li + li::before {
      content: none;
    }
    li:not(.is-now) .l {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
</style>
