<script lang="ts">
  // "Call / WhatsApp" for the number in public.settings: About sheet and status page.
  // Nothing is drawn without a usable number.
  import { t } from '#lib/i18n/index.svelte.ts';
  import Icon from './Icon.svelte';

  let { phone, testid }: { phone: string | null | undefined; testid: string } = $props();

  const digits = $derived((phone ?? '').replace(/[^\d+]/g, ''));
</script>

{#if digits.length >= 6}
  <div class="acts" data-testid={testid}>
    <a class="pbtn pbtn--ghost" href={`tel:${digits}`}
      ><Icon name="call" size={18} />{t('about.call')}</a
    >
    <a
      class="pbtn pbtn--ghost"
      href={`https://wa.me/${digits.replace(/^\+/, '')}`}
      target="_blank"
      rel="noopener noreferrer"><Icon name="chat" size={18} />{t('about.whatsapp')}</a
    >
  </div>
{/if}

<style>
  .acts {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    margin-top: 12px;
  }
  .acts .pbtn {
    min-height: 48px;
    padding: 0 20px;
  }
</style>
