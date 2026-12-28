<script lang="ts">
  import CheckIcon from "@tabler/icons-svelte-runes/icons/check";
  import MinusIcon from "@tabler/icons-svelte-runes/icons/minus";
  import { Checkbox as CheckboxPrimitive } from "bits-ui";

  import { cn } from "#lib/utils.js";

  import type { WithoutChildrenOrChild } from "#lib/utils.js";

  let {
    checked = $bindable(false),
    class: className,
    indeterminate = $bindable(false),
    ref = $bindable(null),
    ...restProps
  }: WithoutChildrenOrChild<CheckboxPrimitive.RootProps> = $props();
</script>

<CheckboxPrimitive.Root
  bind:ref
  data-slot="checkbox"
  class={cn(
    "peer flex size-4 shrink-0 items-center justify-center rounded-lg border border-input shadow-xs transition-shadow outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 enabled:hover:not-focus-visible:outline-2 enabled:hover:not-focus-visible:outline-offset-2 enabled:hover:not-focus-visible:outline-primary enabled:hover:not-focus-visible:outline-solid disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground dark:bg-input/30 dark:aria-invalid:ring-destructive/40 dark:data-[state=checked]:bg-primary",
    className,
  )}
  bind:checked
  bind:indeterminate
  {...restProps}
>
  {#snippet children({ checked, indeterminate })}
    {#key checked}
      <div data-slot="checkbox-indicator" class="animate-check-pulse text-current">
        {#if checked}
          <CheckIcon class="size-3.5" />
        {:else if indeterminate}
          <MinusIcon class="size-3.5" />
        {/if}
      </div>
    {/key}
  {/snippet}
</CheckboxPrimitive.Root>
