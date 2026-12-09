<script lang="ts">
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from './Icon.svelte';

  let { value = $bindable('') }: { value?: string } = $props();
  let input = $state<HTMLInputElement>();
</script>

<div class="search" role="search">
  <label for="menu-search" class="sr-only">{t('menu.search')}</label>
  <span class="search__ic"><Icon name="search" size={20} /></span>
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
  {#if value}
    <button
      type="button"
      class="search__clr"
      aria-label={t('menu.clearSearch')}
      onclick={() => {
        value = '';
        input?.focus();
      }}><Icon name="close" size={18} /></button
    >
  {/if}
</div>

<style>
  .search {
    position: relative;
    margin: 4px 20px 16px;
  }
  .search__ic {
    position: absolute;
    left: 14px;
    top: 50%;
    transform: translateY(-50%);
    color: var(--ink2);
    pointer-events: none;
  }
  input {
    width: 100%;
    min-height: 48px;
    padding: 10px 48px 10px 44px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
    font-size: 16px; /* no iOS zoom on focus */
    -webkit-appearance: none;
    appearance: none;
  }
  input:focus {
    outline: none;
    border-color: var(--ink);
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  .search__clr {
    position: absolute;
    right: 2px;
    top: 2px;
    width: 44px;
    height: 44px;
    display: grid;
    place-items: center;
    color: var(--ink2);
  }
</style>
