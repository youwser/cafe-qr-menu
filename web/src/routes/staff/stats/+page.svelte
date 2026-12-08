<script lang="ts">
  // Today's stats — PLACEHOLDER. Use rpc('get_today_stats') (owner only) and
  // $lib/util/csv toCsv() for the export (orders + order_items for the business day).
  import { t } from '#lib/i18n/index.svelte.ts';
</script>

<h1>{t('staff.stats')}</h1>
<p class="placeholder">{t('staff.statsPlaceholder')}</p>
