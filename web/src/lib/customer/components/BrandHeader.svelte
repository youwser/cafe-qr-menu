<script lang="ts">
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from './Icon.svelte';

  let { name }: { name: string } = $props();
  // "Kopi Kinari (placeholder)" -> main name + small suffix, like the prototype
  const parts = $derived(/^(.*?)\s*(\(.*\))\s*$/.exec(name));
</script>

<header class="hdr">
  <h1 class="brand">
    {#if parts}{parts[1]}<small>{parts[2]}</small>{:else}{name}{/if}
  </h1>
  <p class="tag"><Icon name="bag" size={18} />{t('app.takeaway')}</p>
</header>

<style>
  .hdr {
    padding: 24px 20px 16px;
  }
  .brand {
    font-size: 24px;
    font-weight: 500;
    letter-spacing: 0.05em;
    line-height: 1.2;
  }
  small {
    display: block;
    font-size: 13px;
    font-weight: 400;
    letter-spacing: 0.04em;
    color: var(--ink2);
  }
  .tag {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-top: 10px;
    padding: 3px 10px 3px 8px;
    border: 1px solid var(--line);
    border-radius: var(--r);
    background: var(--surface);
    font-size: 14px;
  }
</style>
