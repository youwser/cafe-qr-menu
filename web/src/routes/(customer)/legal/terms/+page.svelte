<script lang="ts">
  import LegalPage from '#lib/legal/LegalPage.svelte';
  import en from '#lib/legal/content/terms.en.md?raw';
  import ms from '#lib/legal/content/terms.ms.md?raw';
</script>

<LegalPage {en} {ms} />
