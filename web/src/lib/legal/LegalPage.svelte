<script lang="ts">
  // One policy page: back button, EN / BM switch, draft banner and the text. The text
  // comes from the markdown files in ./content, rendered as data (no HTML strings).
  import { onMount } from 'svelte';
  import { afterNavigate } from '$app/navigation';
  import { resolve } from '$app/paths';
  import { shopName } from '#lib/config.ts';
  import { OWNER_DETAILS, POLICIES_DRAFT } from '#lib/customer/business.ts';
  import { menuStore } from '#lib/customer/menu.svelte.ts';
  import Icon from '#lib/customer/components/Icon.svelte';
  import LegalLinks from '#lib/customer/components/LegalLinks.svelte';
  import { locale, setLocale, t, tEnglish } from '#lib/i18n/index.svelte.ts';
  import { LOCALES, LOCALE_NAMES, htmlLang } from '#lib/i18n/locale.ts';
  import { parsePolicy, type Seg } from './policy.ts';

  let { en, ms }: { en: string; ms: string } = $props();

  /** The text's language: there is no Chinese policy text, so English stands in. */
  const lang = $derived(locale() === 'ms' ? 'ms' : 'en');
  /** Came here from another page of the app: Back returns there (cart, menu). */
  let cameFromApp = false;

  const settings = $derived(menuStore.menu?.settings ?? null);
  const loading = $derived(!menuStore.menu && !menuStore.failed && !menuStore.notConfigured);

  const blocks = $derived.by(() => {
    // a value still on its way is "…", never a premature "To be provided"
    const fromDb = (v: string | null | undefined) => (loading ? '…' : v);
    return parsePolicy(lang === 'ms' ? ms : en, {
      draft: POLICIES_DRAFT,
      missing: lang === 'en' ? tEnglish('legal.tbp') : t('legal.tbp'),
      values: {
        BUSINESS_NAME: fromDb(settings?.business_name),
        CONTACT_PHONE: fromDb(settings?.contact_phone),
        GATEWAY_NAME: fromDb(settings?.payment_gateway),
        SSM_NO: OWNER_DETAILS.ssmNo,
        ADDRESS: OWNER_DETAILS.address,
        CONTACT_EMAIL: OWNER_DETAILS.email,
        PRIVACY_CONTACT: OWNER_DETAILS.privacyContact,
        EFFECTIVE_DATE: OWNER_DETAILS.effectiveDate,
        REFUND_RULES: OWNER_DETAILS.refundRules
      }
    });
  });
  const title = $derived(
    blocks
      .flatMap((b) => (b.type === 'h1' ? b.segs : []))
      .map((s) => s.text)
      .join('')
  );

  afterNavigate((nav) => {
    cameFromApp = !!nav.from;
  });

  function back(e: MouseEvent) {
    if (!cameFromApp) return; // opened directly: follow the link to the menu
    e.preventDefault();
    history.back();
  }

  onMount(() => void menuStore.ensureFresh());
</script>

<svelte:head><title>{title} · {shopName(settings?.business_name)}</title></svelte:head>

{#snippet text(segs: Seg[])}
  {#each segs as s, i (i)}{#if s.bold}<strong>{s.text}</strong>{:else}{s.text}{/if}{/each}
{/snippet}

<main class="cust legal">
  <div class="crow crow--back">
    <a
      class="cbtn"
      href={resolve('/(customer)')}
      aria-label={t('menu.backToMenu')}
      onclick={back}
      data-testid="back"><Icon name="back" size={18} stroke={1.8} /></a
    >
    <div class="langs" role="group" aria-label={t('legal.language')}>
      {#each LOCALES as l (l)}
        <button
          type="button"
          class="lang"
          lang={htmlLang(l)}
          aria-pressed={locale() === l}
          onclick={() => void setLocale(l)}
          data-testid="lang-{l}">{LOCALE_NAMES[l]}</button
        >
      {/each}
    </div>
  </div>

  {#if POLICIES_DRAFT}
    <p class="draft" role="note" data-testid="draft-banner">{t('legal.draft')}</p>
  {/if}
  {#if locale() === 'zh'}
    <p class="note" role="note" data-testid="english-only">{t('legal.englishOnly')}</p>
  {/if}
  {#if menuStore.failed}
    <div class="failed" role="status">
      <p>{t('legal.loadError')}</p>
      <button type="button" class="pbtn pbtn--ghost" onclick={() => menuStore.load()}
        >{t('app.retry')}</button
      >
    </div>
  {/if}

  <article class="doc" {lang} data-testid="policy">
    {#each blocks as b, i (i)}
      {#if b.type === 'h1'}
        <h1 class="head">{@render text(b.segs)}</h1>
      {:else if b.type === 'h2'}
        <h2 class="head">{@render text(b.segs)}</h2>
      {:else if b.type === 'p'}
        <p>
          {#each b.lines as line, n (n)}{#if n}<br />{/if}{@render text(line)}{/each}
        </p>
      {:else if b.type === 'ul' || b.type === 'ol'}
        <svelte:element this={b.type}>
          {#each b.items as item, n (n)}<li>{@render text(item)}</li>{/each}
        </svelte:element>
      {/if}
    {/each}
  </article>

  <div class="more"><LegalLinks /></div>
</main>

<style>
  .legal {
    padding-bottom: calc(32px + var(--safe-b));
  }
  .crow {
    flex-wrap: wrap;
  }
  .langs {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
  }
  .lang {
    min-width: 44px;
    min-height: 44px;
    padding: 0 16px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    font-size: 0.875rem;
    font-weight: 600;
  }
  .lang[aria-pressed='true'] {
    background: var(--ink);
    border-color: var(--ink);
    color: var(--surface);
  }
  .draft {
    margin: 16px var(--gutter) 0;
    padding: 12px 16px;
    border: 2px dashed var(--accent);
    border-radius: var(--radius-sm);
    background: var(--blush);
    color: var(--accent);
    font-weight: 700;
    text-align: center;
  }
  .note {
    margin: 16px var(--gutter) 0;
    color: var(--ink2);
  }
  .failed {
    margin: 16px var(--gutter) 0;
  }
  .doc {
    padding: 0 var(--gutter);
    overflow-wrap: anywhere;
    line-height: 1.6;
  }
  .doc h1 {
    margin-top: 20px;
    font-size: min(1.75rem, 12vw);
    line-height: 1.25;
  }
  .doc h2 {
    margin-top: 28px;
    font-size: 1.1875rem;
    line-height: 1.35;
  }
  .doc p,
  .doc :global(ul),
  .doc :global(ol) {
    margin-top: 12px;
  }
  .doc :global(ul) {
    list-style: disc;
  }
  .doc :global(ol) {
    list-style: decimal;
  }
  .doc :global(ul),
  .doc :global(ol) {
    padding-left: 22px;
  }
  .doc li {
    margin-top: 6px;
  }
  .more {
    margin-top: 32px;
    padding: 0 var(--gutter);
  }
</style>
