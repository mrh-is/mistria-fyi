<script lang="ts">
  import { cn } from "#lib/utils.js";

  import type { HTMLAttributes } from "svelte/elements";

  import type { WithElementRef } from "#lib/utils.js";

  let {
    children,
    class: className,
    ref = $bindable(null),
    ...restProps
  }: WithElementRef<HTMLAttributes<HTMLDivElement>> = $props();
</script>

<div
  bind:this={ref}
  data-slot="alert-dialog-header"
  class={cn("flex flex-col gap-2 text-center sm:text-left", className)}
  {...restProps}
>
  {@render children?.()}
</div>
