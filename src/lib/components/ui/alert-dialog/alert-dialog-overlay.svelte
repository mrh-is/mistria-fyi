<script lang="ts">
  import { AlertDialog as AlertDialogPrimitive } from "bits-ui";

  import { cn } from "#lib/utils.js";

  import type { WithoutChildrenOrChild } from "#lib/utils.js";

  let {
    class: className,
    ref = $bindable(null),
    ...restProps
  }: WithoutChildrenOrChild<AlertDialogPrimitive.OverlayProps> = $props();
</script>

<AlertDialogPrimitive.Overlay
  bind:ref
  data-slot="alert-dialog-overlay"
  class={cn(
    "fixed inset-0 z-50 bg-black/50 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0",
    className,
  )}
  {...restProps}
/>
