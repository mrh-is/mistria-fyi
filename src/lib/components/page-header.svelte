<script lang="ts">
  import { page } from "$app/state";
  import type { Path } from "$app/types";
  import IconArrowLeft from "@tabler/icons-svelte-runes/icons/arrow-left";
  import type { Snippet } from "svelte";

  import { Icon } from "#lib/components/icon/index.js";
  import type { CategoryKey } from "#lib/engine/categories.js";
  import type { CategoryProgress } from "#lib/engine/progress.js";
  import { formatNumber } from "#lib/utils/format.js";
  import { localizedHref } from "#lib/utils/localized-href.js";
  import { FULL_PERCENT } from "#lib/utils/units.js";

  let {
    backHref = "",
    backLabel = /* @wc-context: page header back to home */ "Back to home",
    category,
    icon,
    progress,
    ref = $bindable<HTMLElement | undefined>(undefined),
    title,
  }: {
    backHref?: Path;
    backLabel?: string;
    category?: CategoryKey;
    icon?: Snippet<[string]>;
    progress?: CategoryProgress;
    ref?: HTMLElement | undefined;
    title: string;
  } = $props();

  const pct = $derived(
    progress !== undefined && progress.total > 0
      ? Math.round((progress.completed / progress.total) * FULL_PERCENT)
      : undefined,
  );

  const todoPct = $derived(
    progress !== undefined && progress.total > 0
      ? (progress.todo / progress.total) * FULL_PERCENT
      : 0,
  );
</script>

<header
  bind:this={ref}
  class={[
    "page-header",
    { "page-header--category": category !== undefined, "page-header--complete": pct === 100 },
  ]}
  data-page-header={category === undefined ? "generic" : "category"}
  style={
    category !== undefined && pct !== undefined
      ? `--category-progress-percent: ${pct}%; --category-todo-percent: ${todoPct}%;`
      : undefined
  }
>
  <a class="page-header__back" href={localizedHref(backHref)} aria-label={backLabel}>
    <IconArrowLeft class="size-5" />
  </a>
  {#if category === undefined}
    {@render icon?.("size-5")}
  {/if}
  <h1 class="page-header__title" data-testid="page-header-title">{title}</h1>
  {#if pct !== undefined && progress !== undefined}
    <span class="page-header__count">
      <span class="sr-only" aria-live="polite">
        {`${formatNumber(progress.completed, page.data.locale)} of ${formatNumber(progress.total, page.data.locale)} completed`}
      </span>
      <span aria-hidden="true">
        {formatNumber(progress.completed, page.data.locale)} /
        {formatNumber(progress.total, page.data.locale)}
      </span>
    </span>
  {/if}
  {#if category !== undefined}
    <span class="page-header__ribbon" data-page-header-ribbon aria-hidden="true">
      <Icon.Category {category} class="page-header__icon" />
    </span>

    <span class="page-header__edge-mask" aria-hidden="true"></span>
    <span class="page-header__progress" aria-hidden="true"><i></i><b></b></span>
  {/if}
</header>

<style>
  .page-header {
    position: sticky;
    top: 0;
    z-index: var(--z-page-header);
    display: flex;
    min-width: 0;
    align-items: center;
    gap: 8px;
    padding: max(16px, env(safe-area-inset-top)) 16px 12px;
    border-bottom: 1px solid color-mix(in srgb, var(--color-ink-hairline) 50%, transparent);
    background: var(--color-paper);
  }

  .page-header--category {
    isolation: isolate;
    min-height: 62px;
    padding-right: 69px;
    border-bottom: 0;
    background: var(--color-paper-raised);
    box-shadow: var(--shadow-small);
  }

  .page-header__back {
    position: relative;
    z-index: 2;
    display: flex;
    min-width: 44px;
    min-height: 44px;
    align-items: center;
    justify-content: center;
    margin-left: -12px;
    color: var(--color-ink-muted);
  }

  .page-header__back:is(:hover, :focus-visible) {
    color: var(--color-ink);
    outline: 2px solid var(--primary);
    outline-offset: -6px;
  }

  .page-header__title {
    position: relative;
    z-index: 2;
    min-width: 0;
    flex: 1;
    margin: -0.35em 0 -0.35em -0.06em;
    overflow: hidden;
    padding: 0.35em 0 0.35em 0.06em;
    font-family: var(--font-display);
    font-size: var(--text-2xl);
    font-style: var(--font-display-style);
    font-weight: 400;
    line-height: 1.15;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .page-header__count {
    position: relative;
    z-index: 2;
    display: grid;
    flex-shrink: 0;
    justify-items: end;
    color: var(--color-ink-muted);
    font-family: var(--font-data);
    font-size: var(--text-xs);
  }

  .page-header__ribbon {
    position: absolute;
    top: 7px;
    right: 0;
    bottom: 7px;
    z-index: 0;
    display: grid;
    place-items: center;
    width: var(--size-ribbon-width);
    color: var(--color-ribbon-foreground);
    background: var(--primary);
    clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%, 8px 50%);
  }

  .page-header__ribbon :global(.page-header__icon) {
    width: 24px;
    height: 24px;
  }

  .page-header--complete .page-header__ribbon::after {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 0;
    width: 9px;
    background:
      linear-gradient(
          to top right,
          transparent 46%,
          var(--color-ribbon-fill) 48% 57%,
          transparent 59%
        )
        top / 9px 50% no-repeat,
      linear-gradient(
          to bottom right,
          transparent 46%,
          var(--color-ribbon-fill) 48% 57%,
          transparent 59%
        )
        bottom / 9px 50% no-repeat;
    content: "";
  }

  .page-header__edge-mask {
    display: none;
  }

  .page-header__progress {
    position: absolute;
    right: 0;
    bottom: 0;
    left: 0;
    z-index: 2;
    display: flex;
    height: 3px;
    background: color-mix(in srgb, var(--primary) 13%, transparent);
  }

  .page-header__progress i {
    display: block;
    width: var(--category-progress-percent);
    height: 100%;
    background: var(--primary);
    transition: width 300ms ease-out;
  }

  /* The To do share: a quiet tint, because the shelf already says something's doable. */
  .page-header__progress b {
    display: block;
    width: var(--category-todo-percent);
    height: 100%;
    background: color-mix(in srgb, var(--primary) 34%, transparent);
    transition: width 300ms ease-out;
  }

  /* Ribbons hang in the gutter beside the column; landscape phones have no gutter (app.css). */
  @media (min-width: 701px) and (min-height: 501px) {
    .page-header--category {
      padding-right: 16px;
    }

    .page-header__ribbon {
      right: calc(-1 * var(--size-ribbon-width));
      width: var(--size-ribbon-width);
      padding-left: 0;
      clip-path: polygon(0 0, 100% 0, calc(100% - 8px) 50%, 100% 100%, 0 100%);
    }

    .page-header__edge-mask {
      position: absolute;
      inset: 0 0 0 auto;
      z-index: 1;
      display: block;
      width: 8px;
      background: var(--color-paper-raised);
    }

    .page-header--complete .page-header__ribbon::after {
      right: 0;
      left: auto;
      background:
        linear-gradient(
            to top left,
            transparent 46%,
            var(--color-ribbon-fill) 48% 57%,
            transparent 59%
          )
          top / 9px 50% no-repeat,
        linear-gradient(
            to bottom left,
            transparent 46%,
            var(--color-ribbon-fill) 48% 57%,
            transparent 59%
          )
          bottom / 9px 50% no-repeat;
    }
  }

  /*
   * A short window (a phone held sideways, or 200% zoom) pins the header, a section head, & the
   * toolbar at once, so the header gives up its top & bottom margins (F5).
   */
  @media (max-height: 31.25rem) {
    .page-header {
      padding-block: max(4px, env(safe-area-inset-top)) 4px;
    }

    .page-header--category {
      min-height: 52px;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .page-header__progress i,
    .page-header__progress b {
      transition-duration: 0.01ms;
    }
  }

  /*
   * At book widths the header is the page's running head, with the tools in its row (book-shell).
   * It spans the page's centered column even where the page's content keeps the narrower column it
   * was built for: the margins reach from the content's column out to the page's (`cqi` is the
   * book body's width).
   */
  @media (min-width: 48rem) and (min-height: 34rem) {
    :global(.book--tools) .page-header {
      margin-inline: calc((100% - min(100cqi, 72rem)) / 2);
    }

    :global(.book--tools:not(:has(.write-blocked))) .page-header {
      min-block-size: var(--ledger-header-height);
      padding-block: 0.5rem;
      padding-inline-end: calc(var(--ledger-tools-width) + var(--ledger-tools-edge) + 0.75rem);
    }

    :global(.book--tools) .page-header__ribbon {
      right: 0;
      clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%, 8px 50%);
    }

    :global(.book--tools) .page-header__edge-mask {
      display: none;
    }

    :global(.book--tools) .page-header--complete .page-header__ribbon::after {
      right: auto;
      left: 0;
      background:
        linear-gradient(
            to top right,
            transparent 46%,
            var(--color-ribbon-fill) 48% 57%,
            transparent 59%
          )
          top / 9px 50% no-repeat,
        linear-gradient(
            to bottom right,
            transparent 46%,
            var(--color-ribbon-fill) 48% 57%,
            transparent 59%
          )
          bottom / 9px 50% no-repeat;
    }
  }

  /*
   * At half-screen widths (960 to 1,080 px on common displays) the ribbon crowds the tools & the
   * thumb tabs, and the active thumb tab already marks the page (F38).
   */
  @media (min-width: 48rem) and (max-width: 68.74rem) and (min-height: 34rem) {
    :global(.book--tools) .page-header__ribbon {
      display: none;
    }
  }
</style>
