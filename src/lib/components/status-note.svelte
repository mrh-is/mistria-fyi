<script lang="ts" module>
  export type StatusNoteTone = "error" | "success" | "warning";
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  let {
    children,
    class: className = "",
    tone,
  }: { children: Snippet; class?: string; tone: StatusNoteTone } = $props();
</script>

<!-- Errors & warnings interrupt; a success note is read in place. -->
<div
  class="status-note status-note--{tone} {className}"
  role={tone === "success" ? undefined : "alert"}
>
  {@render children()}
</div>

<style>
  /* The hue alone falls under 4.5:1 on its own tint, so text deepens it toward the theme's ink. */
  .status-note {
    --status-note-color: var(--color-status-success);

    padding: 0.75rem;
    border-radius: var(--radius-md);
    background: color-mix(in srgb, var(--status-note-color) 10%, var(--color-paper));
    color: color-mix(in srgb, var(--status-note-color) 80%, var(--color-ink));
  }

  .status-note--error {
    --status-note-color: var(--destructive);
  }

  .status-note--warning {
    --status-note-color: var(--color-status-warning);
  }
</style>
