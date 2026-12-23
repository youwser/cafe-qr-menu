<script lang="ts">
  import LegalPage from '#lib/legal/LegalPage.svelte';
  import en from '#lib/legal/content/privacy.en.md?raw';
  import ms from '#lib/legal/content/privacy.ms.md?raw';
</script>

<LegalPage {en} {ms} />
