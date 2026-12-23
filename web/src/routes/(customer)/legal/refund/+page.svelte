<script lang="ts">
  import LegalPage from '#lib/legal/LegalPage.svelte';
  import en from '#lib/legal/content/refund.en.md?raw';
  import ms from '#lib/legal/content/refund.ms.md?raw';
</script>

<LegalPage {en} {ms} />
