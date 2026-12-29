<script lang="ts">
  import { flushSync } from "svelte";
  import { prefersReducedMotion } from "svelte/motion";

  import { nameCollator } from "#lib/data/names.js";
  import type { LocaleCode } from "#lib/types/locale.js";

  let {
    entries,
    locale,
    revealTargets,
  }: {
    entries: { id: string; name: string }[];
    locale: LocaleCode;
    /** Puts every entry's record on the page, for a record that sits in a closed fold. */
    revealTargets?: () => void;
  } = $props();

  let scrubbing = $state(false);
  let lastScrubbedInitial = $state<string>();
  let scrubStartInitial = $state<string>();
  let suppressPointerClick = $state(false);
  /**
   * One button per initial, in the locale's collation order. Initials the collator treats as the
   * same letter ("E" and "É" under base sensitivity) share the first one's button.
   */
  let initials = $derived.by(() => {
    const collator = nameCollator(locale);
    const firsts: { id: string; initial: string }[] = [];
    for (const entry of entries) {
      const [first] = entry.name;
      const initial = first?.toLocaleUpperCase(locale);
      if (
        initial !== undefined &&
        !firsts.some((existing) => collator.compare(existing.initial, initial) === 0)
      ) {
        firsts.push({ id: entry.id, initial });
      }
    }
    return firsts.toSorted((left, right) => collator.compare(left.initial, right.initial));
  });

  /** The record an initial jumps to, revealing it first if it isn't on the page yet. */
  const findTarget = (id: string): HTMLElement | null => {
    const selector = `#${CSS.escape(id)}`;
    const target = document.querySelector<HTMLElement>(selector);
    if (target || !revealTargets) {
      return target;
    }
    flushSync(revealTargets);
    return document.querySelector<HTMLElement>(selector);
  };

  const activate = ({ id, initial }: { id: string; initial: string }): void => {
    if (scrubbing && lastScrubbedInitial === initial) {
      return;
    }
    const target = findTarget(id);
    if (!target) {
      return;
    }

    lastScrubbedInitial = initial;
    target.focus({ preventScroll: true });
    target.scrollIntoView({
      behavior: prefersReducedMotion.current ? "auto" : "smooth",
      block: "center",
    });
  };

  const cancelScrub = (): void => {
    scrubbing = false;
    lastScrubbedInitial = undefined;
    scrubStartInitial = undefined;
    suppressPointerClick = false;
  };

  const handleClick = (event: MouseEvent, entry: { id: string; initial: string }): void => {
    if (suppressPointerClick && event.detail > 0) {
      suppressPointerClick = false;
      return;
    }
    suppressPointerClick = false;
    activate(entry);
  };

  const scrub = (event: PointerEvent): void => {
    if (!scrubbing) {
      return;
    }
    const button = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLButtonElement>("[data-villager-index-initial]");
    const initial = button?.dataset.villagerIndexInitial;
    const entry = initials.find((candidate) => candidate.initial === initial);
    if (entry) {
      activate(entry);
    }
  };

  const startScrub = (event: PointerEvent, entry: { id: string; initial: string }): void => {
    scrubbing = true;
    scrubStartInitial = entry.initial;
    suppressPointerClick = false;
    lastScrubbedInitial = undefined;
    try {
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    } catch {
      // Browsers throw if the pointer is no longer active; scrubbing still works without capture.
    }
    activate(entry);
  };

  const stopScrub = (): void => {
    suppressPointerClick =
      lastScrubbedInitial !== undefined && lastScrubbedInitial !== scrubStartInitial;
    scrubbing = false;
    lastScrubbedInitial = undefined;
    scrubStartInitial = undefined;
  };
</script>

<nav
  class="villager-index"
  style="--villager-index-initial-count: {initials.length}"
  aria-label="Villager alphabet"
  data-scrubbing={scrubbing}
  onpointermove={scrub}
  onpointerup={stopScrub}
  onpointercancel={cancelScrub}
>
  {#each initials as entry (entry.initial)}
    <button
      type="button"
      data-villager-index-initial={entry.initial}
      data-scrub-target={scrubbing && lastScrubbedInitial === entry.initial}
      aria-label={`Jump to ${entry.initial}, first villager record`}
      onpointerdown={(event) => {
        startScrub(event, entry);
      }}
      onclick={(event) => {
        handleClick(event, entry);
      }}
    >
      {entry.initial}
    </button>
  {/each}
</nav>

<style>
  .villager-index {
    position: fixed;
    top: 50dvh;
    right: max(10px, calc((100vw - 32rem) / 2 + 10px));
    z-index: 9;
    display: grid;
    width: 24px;
    height: min(calc(100dvh - 152px), calc(var(--villager-index-initial-count) * 24px));
    grid-template-rows: repeat(var(--villager-index-initial-count), minmax(0, 1fr));
    background: transparent;
    touch-action: none;
    transform: translateY(-50%);
  }

  /* The column spans the full width on landscape phones (app.css's `landscape-phone`). */
  @media (orientation: landscape) and (max-height: 500px) {
    .villager-index {
      right: calc(10px + env(safe-area-inset-right));
    }
  }

  .villager-index button {
    display: grid;
    min-width: 24px;
    min-height: 0;
    place-items: center;
    border: 0;
    background: transparent;
    color: var(--color-ink-muted);
    font-family: var(--font-data);
    font-size: var(--text-3xs);
    line-height: 1;
  }

  .villager-index button:is(:focus-visible, [data-scrub-target="true"]) {
    background: color-mix(in srgb, var(--color-category-villagers) 12%, transparent);
    color: var(--color-category-villagers);
    outline: 2px solid var(--color-category-villagers);
    outline-offset: 0;
  }

  @media (hover: hover) {
    .villager-index:not([data-scrubbing="true"]) button:hover {
      background: color-mix(in srgb, var(--color-category-villagers) 12%, transparent);
      color: var(--color-category-villagers);
      outline: 2px solid var(--color-category-villagers);
      outline-offset: 0;
    }
  }
</style>
