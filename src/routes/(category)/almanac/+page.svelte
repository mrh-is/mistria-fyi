<script lang="ts">
  import type { PageProps } from "./$types";
  import AlmanacLedger from "./almanac-ledger.svelte";

  let { data }: PageProps = $props();
  let locale = $derived(data.locale);
</script>

<AlmanacLedger {locale} />
