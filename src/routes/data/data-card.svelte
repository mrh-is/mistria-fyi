<script lang="ts">
  import type { Snippet } from "svelte";

  import { Icon } from "#lib/components/icon/index.js";
  import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
  } from "#lib/components/ui/collapsible/index.js";

  let {
    children,
    open = $bindable(false),
    summary,
    title,
    variant = "default",
  }: {
    children: Snippet;
    open?: boolean;
    summary: string;
    title: string;
    variant?: "danger" | "default";
  } = $props();
</script>

<Collapsible bind:open>
  <div class={["data-card", { "data-card--danger": variant === "danger" }]}>
    <div>
      <CollapsibleTrigger class="data-card__trigger">
        <span class="flex min-w-0 flex-1 flex-col gap-0">
          <span class="data-card__title leading-none font-semibold">
            {title}
          </span>
          <span
            aria-hidden={open}
            class="overflow-hidden text-xs text-muted-foreground transition-[max-height,margin-top,opacity] duration-150 ease-out motion-reduce:transition-none {open
              ? 'mt-0 max-h-0 opacity-0'
              : 'mt-1.5 max-h-12 opacity-100'}"
          >
            {summary}
          </span>
        </span>
        <Icon.UI
          type="disclosure"
          class="mt-0.5 size-5 shrink-0 text-muted-foreground transition-transform duration-200 ease-out motion-reduce:transition-none {open
            ? 'rotate-90'
            : ''}"
        />
      </CollapsibleTrigger>
    </div>
    <CollapsibleContent
      forceMount
      aria-hidden={!open}
      inert={!open}
      class="grid overflow-hidden transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none {open
        ? 'grid-rows-[1fr] opacity-100'
        : 'grid-rows-[0fr] opacity-0'}"
    >
      <div class="min-h-0 overflow-hidden">
        <div class="data-card__content">
          {@render children()}
        </div>
      </div>
    </CollapsibleContent>
  </div>
</Collapsible>

<style>
  .data-card {
    /* Horizontal content padding; full-bleed children (like sync codes) cancel it. */
    --data-card-inset: 14px;

    border: 1px solid color-mix(in srgb, var(--color-ink-hairline) 34%, transparent);
    border-left: 3px solid var(--color-home-accent);
    background: var(--color-paper-raised);
    box-shadow: var(--shadow-small);
  }

  .data-card--danger {
    border-color: color-mix(in srgb, var(--destructive) 35%, transparent);
    border-left-color: var(--destructive);
  }

  /* Plain --destructive falls under 4.5:1 on dark raised paper; deepen it toward the ink. */
  .data-card--danger .data-card__title {
    color: color-mix(in srgb, var(--destructive) 80%, var(--color-ink));
  }

  :global(.data-card__trigger) {
    display: flex;
    width: 100%;
    align-items: flex-start;
    gap: 12px;
    padding: 13px 14px;
    text-align: left;
  }

  :global(.data-card__trigger:focus-visible) {
    outline: 2px solid var(--primary);
    outline-offset: 2px;
  }

  .data-card__content {
    padding: 8px var(--data-card-inset) 16px;
    border-top: 1px dashed color-mix(in srgb, var(--color-ink-hairline) 34%, transparent);
  }
</style>
