<script lang="ts">
  import type { Snippet } from "svelte";
  import type { Attachment } from "svelte/attachments";
  import { prefersReducedMotion } from "svelte/motion";
  import { fade, fly } from "svelte/transition";

  import { trapFocus } from "#lib/attachments/trap-focus.js";

  let {
    animateOut = false,
    children,
    closeLabel,
    element = $bindable(),
    focus,
    label,
    onClose,
    scrim = false,
    style,
  }: {
    /** Play the fly-out transition when the overlay unmounts. */
    animateOut?: boolean;
    children: Snippet;
    closeLabel: string;
    element?: HTMLElement | undefined;
    focus?: Attachment<HTMLElement>;
    label?: string;
    onClose: () => void;
    /** Dim the page behind the panel, so the panel reads as separate from it. */
    scrim?: boolean;
    style?: string;
  } = $props();
</script>

<button
  class={
    scrim
      ? // The toolbar's layer: it comes earlier in the DOM, so the toolbar stays on top & clickable.
        "fixed inset-x-0 top-[-100dvh] bottom-[-100dvh] z-[var(--z-toolbar)] bg-black/35 dark:bg-black/60"
      : "fixed inset-x-0 top-[-100dvh] bottom-[-100dvh] z-0"
  }
  type="button"
  aria-label={closeLabel}
  tabindex="-1"
  onclick={onClose}
  in:fade={{ duration: scrim && !prefersReducedMotion.current ? 150 : 0 }}
  out:fade={{ duration: scrim && animateOut && !prefersReducedMotion.current ? 150 : 0 }}
></button>
<div
  bind:this={element}
  {@attach focus}
  {@attach label ? trapFocus(onClose) : undefined}
  class="fixed right-0 bottom-safe-offset-16 left-0 z-[var(--z-panel)] mx-auto max-w-lg px-3 outline-none"
  role={label ? "dialog" : undefined}
  aria-label={label}
  aria-modal={label ? "true" : undefined}
  tabindex="-1"
  {style}
  in:fly={{ duration: prefersReducedMotion.current ? 0 : 150, y: 8 }}
  out:fly={{ duration: animateOut && !prefersReducedMotion.current ? 150 : 0, y: 8 }}
>
  {@render children()}
</div>
