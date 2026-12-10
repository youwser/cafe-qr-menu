<script lang="ts">
  // Search pill. While a query is typed it gets a back button (clears the search and
  // returns to the full menu) and a clear button inside the pill.
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from './Icon.svelte';

  let { value = $bindable('') }: { value?: string } = $props();
  let input = $state<HTMLInputElement>();
  const active = $derived(value.length > 0);
</script>

<div class="srow" class:is-active={active}>
  {#if active}
    <button
      type="button"
      class="cbtn"
      aria-label={t('menu.backToMenu')}
      onclick={() => (value = '')}
      data-testid="search-back"><Icon name="back" size={18} stroke={1.8} /></button
    >
  {/if}
  <div class="search" role="search">
    <label for="menu-search" class="sr-only">{t('menu.search')}</label>
    <span class="search__ic"><Icon name="search" size={18} stroke={1.7} /></span>
    <input
      bind:this={input}
      id="menu-search"
      type="search"
      bind:value
      placeholder={t('menu.search')}
      autocomplete="off"
      autocapitalize="off"
      spellcheck="false"
      enterkeyhint="search"
      data-testid="menu-search"
    />
    {#if active}
      <button
        type="button"
        class="search__clr"
        aria-label={t('menu.clearSearch')}
        onclick={() => {
          value = '';
          input?.focus();
        }}><span><Icon name="close" size={12} stroke={2.4} /></span></button
      >
    {/if}
  </div>
</div>

<style>
  .srow {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 24px var(--gutter) 0;
  }
  .srow.is-active {
    margin-left: 14px;
  }
  .search {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    height: 52px;
    padding: 0 4px 0 20px;
    border-radius: var(--pill);
    background: var(--surface);
    box-shadow: var(--shadow-soft);
  }
  .is-active .search {
    outline: 1.5px solid var(--control);
  }
  /* the pill carries the focus ring for the field inside it (Q10) */
  .search:focus-within {
    outline: 2px solid var(--ink);
    outline-offset: 2px;
  }
  .search__ic {
    color: var(--muted-icon);
  }
  .is-active .search__ic {
    color: var(--ink2);
  }
  input {
    flex: 1;
    min-width: 0;
    height: 100%;
    border: 0;
    background: transparent;
    font-size: 16px; /* no iOS zoom on focus */
    -webkit-appearance: none;
    appearance: none;
  }
  input::placeholder {
    color: var(--ink2);
    opacity: 1;
  }
  input:focus {
    outline: none;
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  .search__clr {
    flex: none;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    border-radius: 50%;
  }
  .search__clr span {
    width: 24px;
    height: 24px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    background: var(--oat);
  }
</style>
