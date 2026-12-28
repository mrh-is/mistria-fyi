<script lang="ts">
  import { ToggleGroup as ToggleGroupPrimitive } from "bits-ui";

  import { toggleVariants } from "#lib/components/ui/toggle/index.js";
  import { cn } from "#lib/utils.js";

  import { getToggleGroupCtx } from "./toggle-group.svelte";

  import type { ToggleVariants } from "#lib/components/ui/toggle/index.js";

  let {
    class: className,
    ref = $bindable(null),
    size,
    value = $bindable(),
    variant,
    ...restProps
  }: ToggleGroupPrimitive.ItemProps & ToggleVariants = $props();

  const ctx = getToggleGroupCtx();
</script>

<ToggleGroupPrimitive.Item
  bind:ref
  data-slot="toggle-group-item"
  data-variant={ctx.variant || variant}
  data-size={ctx.size || size}
  data-spacing={ctx.spacing}
  class={cn(
    toggleVariants({
      size: ctx.size || size,
      variant: ctx.variant || variant,
    }),
    "w-auto min-w-0 shrink-0 px-3 focus:z-10 focus-visible:z-10 data-[spacing=0]:rounded-none data-[spacing=0]:shadow-none data-[spacing=0]:first:rounded-l-md data-[spacing=0]:last:rounded-r-md data-[spacing=0]:data-[variant=outline]:border-l-0 data-[spacing=0]:data-[variant=outline]:first:border-l",
    className,
  )}
  {value}
  {...restProps}
/>
