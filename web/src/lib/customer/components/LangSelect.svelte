<script lang="ts">
  // The customer's language. A native select under a pill that shows the current
  // language in its own name: the phone's own picker, keyboard and screen reader
  // support come with it.
  import { locale, setLocale, t } from '#lib/i18n/index.svelte.ts';
  import { LOCALES, LOCALE_NAMES, htmlLang, type Locale } from '#lib/i18n/locale.ts';
  import Icon from './Icon.svelte';
</script>

<label class="lsel">
  <Icon name="globe" size={16} stroke={1.6} />
  <span lang={htmlLang(locale())} aria-hidden="true">{LOCALE_NAMES[locale()]}</span>
  <select
    aria-label={t('legal.language')}
    value={locale()}
    onchange={(e) => void setLocale(e.currentTarget.value as Locale)}
    data-testid="lang-select"
  >
    {#each LOCALES as l (l)}
      <option value={l} lang={htmlLang(l)}>{LOCALE_NAMES[l]}</option>
    {/each}
  </select>
</label>

<style>
  .lsel {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-width: 44px;
    min-height: 44px;
    max-width: 100%;
    padding: 0 14px;
    border: 1px solid var(--control);
    border-radius: var(--pill);
    font-size: 0.8125rem;
    font-weight: 600;
    color: var(--ink);
    overflow-wrap: anywhere;
  }
  .lsel:focus-within {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  select {
    position: absolute;
    inset: -1px;
    width: calc(100% + 2px);
    height: calc(100% + 2px);
    opacity: 0;
    cursor: pointer;
  }
</style>
