<script lang="ts">
  // "Terms · Refunds · Privacy": menu footer, About sheet and the policy pages.
  import { resolve } from '$app/paths';
  import { tIn } from '#lib/i18n/index.svelte.ts';

  let { onfollow, lang = 'en' }: { onfollow?: () => void; lang?: 'en' | 'ms' } = $props();
</script>

<nav class="legal-links" {lang} aria-label={tIn(lang, 'legal.nav')} data-testid="legal-links">
  <a href={resolve('/(customer)/legal/terms')} onclick={onfollow}>{tIn(lang, 'legal.terms')}</a>
  <span aria-hidden="true">·</span>
  <a href={resolve('/(customer)/legal/refund')} onclick={onfollow}>{tIn(lang, 'legal.refunds')}</a>
  <span aria-hidden="true">·</span>
  <a href={resolve('/(customer)/legal/privacy')} onclick={onfollow}>{tIn(lang, 'legal.privacy')}</a>
</nav>

<style>
  .legal-links {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: 8px;
    font-size: 0.875rem;
    color: var(--ink2);
  }
  a {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    color: var(--label);
    font-weight: 600;
  }
</style>
