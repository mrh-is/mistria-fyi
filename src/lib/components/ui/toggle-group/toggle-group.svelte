<script lang="ts" module>
  import { getContext, setContext } from "svelte";

  import { toggleVariants } from "#lib/components/ui/toggle/index.js";

  import type { VariantProps } from "tailwind-variants";

  interface ToggleGroupContext extends ToggleVariants {
    spacing?: number;
  }

  type ToggleVariants = VariantProps<typeof toggleVariants>;

  export function getToggleGroupCtx(): Required<ToggleGroupContext> {
    return getContext<Required<ToggleGroupContext>>("toggleGroup");
  }

  export function setToggleGroupCtx(props: ToggleGroupContext): void {
    setContext("toggleGroup", props);
  }
</script>

<script lang="ts">
  import { ToggleGroup as ToggleGroupPrimitive } from "bits-ui";

  import { cn } from "#lib/utils.js";

  let {
    class: className,
    ref = $bindable(null),
    size = "default",
    spacing = 0,
    value = $bindable(),
    variant = "default",
    ...restProps
  }: { spacing?: number } & ToggleGroupPrimitive.RootProps & ToggleVariants = $props();

  setToggleGroupCtx({
    get size() {
      return size;
    },
    get spacing() {
      return spacing;
    },
    get variant() {
      return variant;
    },
  });
</script>

<!--
Discriminated Unions + Destructing (required for bindable) do not
get along, so we shut typescript up by casting `value` to `never`.
-->
<ToggleGroupPrimitive.Root
  bind:value={value as never}
  bind:ref
  data-slot="toggle-group"
  data-variant={variant}
  data-size={size}
  data-spacing={spacing}
  style={`--gap: ${spacing}`}
  class={cn(
    "group/toggle-group flex w-fit items-center gap-[--spacing(var(--gap))] rounded-md data-[spacing=default]:data-[variant=outline]:shadow-xs",
    className,
  )}
  {...restProps}
/>
