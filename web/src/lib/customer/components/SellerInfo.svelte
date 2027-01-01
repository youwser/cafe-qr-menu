<script lang="ts">
  // Who is selling (Consumer Protection (Electronic Trade Transactions) Regulations
  // 2024): business name, SSM number, address and contact.
  import { OWNER_DETAILS } from '#lib/customer/business.ts';
  import { t } from '#lib/i18n/index.svelte.ts';

  let { name, phone }: { name: string | null | undefined; phone: string | null | undefined } =
    $props();

  const rows = $derived([
    [t('seller.name'), name],
    [t('seller.ssm'), OWNER_DETAILS.ssmNo],
    [t('seller.address'), OWNER_DETAILS.address],
    [t('seller.phone'), phone],
    [t('seller.email'), OWNER_DETAILS.email]
  ] as const);
</script>

<div class="seller" data-testid="seller-info">
  <h2 class="eyebrow">{t('seller.title')}</h2>
  <dl>
    {#each rows as [label, value] (label)}
      <div>
        <dt>{label}</dt>
        <dd>
          {#if value && value === phone}<a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>{phone}</a
            >{:else}{value || t('legal.tbp')}{/if}
        </dd>
      </div>
    {/each}
  </dl>
</div>

<style>
  .seller {
    font-size: 0.8125rem;
    line-height: 1.5;
    color: var(--ink2);
  }
  dl {
    margin-top: 6px;
  }
  dl div {
    display: flex;
    flex-wrap: wrap;
    column-gap: 6px;
  }
  dt::after {
    content: ':';
  }
  /* a 44 px tap target without making the line taller */
  dd a {
    display: inline-block;
    margin: -14px 0;
    padding: 14px 0;
  }
  dd {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
