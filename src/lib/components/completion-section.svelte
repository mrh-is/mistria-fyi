<script lang="ts">
  import type { Snippet } from "svelte";

  import { registerCompletionSection } from "#lib/controllers/completion-scope.svelte.js";

  let { children, complete }: { children: Snippet; complete: boolean } = $props();
  const section = registerCompletionSection(() => complete);
</script>

{#if section.visible}
  {@render children()}
{/if}
