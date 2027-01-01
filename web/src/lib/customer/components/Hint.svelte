<script lang="ts">
  // One-line first-visit tip with a dismiss button. The page decides whether to show it
  // (firstVisit() in ../hints.ts) so it renders with the page and never shifts it later.
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from './Icon.svelte';

  let {
    text,
    testid,
    id,
    ondismiss
  }: { text: string; testid: string; id?: string; ondismiss: () => void } = $props();
</script>

<div class="hint" data-testid={testid}>
  <span class="hint__dot" aria-hidden="true"></span>
  <p {id}>{text}</p>
  <button type="button" class="hint__x" aria-label={t('hint.dismiss')} onclick={ondismiss}
    ><Icon name="close" size={14} stroke={2} /></button
  >
</div>

<style>
  .hint {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 48px;
    padding: 2px 2px 2px 16px;
    border-radius: 16px;
    background: var(--surface);
    box-shadow: var(--shadow-soft);
  }
  .hint__dot {
    flex: none;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--stroke);
  }
  p {
    flex: 1;
    min-width: 0;
    font-size: 0.875rem;
    line-height: 1.45;
    color: var(--ink);
  }
  .hint__x {
    flex: none;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: var(--ink2);
  }
</style>
