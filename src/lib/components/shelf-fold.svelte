<script lang="ts">
  import type { Snippet } from "svelte";
  import { prefersReducedMotion } from "svelte/motion";
  import { slide } from "svelte/transition";

  import { LEDGER_ARRIVAL_EVENT } from "#lib/components/ledger/ledger-context.js";
  import ShelfHeading from "#lib/components/shelf-heading.svelte";
  import type { HeadingLevel } from "#lib/components/shelf-heading.svelte";
  import type { Shelf } from "#lib/engine/shelves.js";

  const DEFAULT_LEVEL = 4;

  /** A shelf that starts closed. Navigating away resets it. */
  let {
    children,
    count,
    explains = false,
    findable = false,
    forceOpen = false,
    level = DEFAULT_LEVEL,
    matchCount,
    openOnArrival = false,
    shelf,
  }: {
    children: Snippet;
    count?: number;
    explains?: boolean;
    /** Lets browser Find open the fold while keeping its contents out of view. */
    findable?: boolean;
    /** Opens the fold for as long as it holds, as a search does. */
    forceOpen?: boolean;
    level?: HeadingLevel;
    matchCount?: number;
    /**
     * Opens the fold when a link targets something inside it. The reader can fold it again while
     * the link stays in the URL, and a repeated link opens it again.
     */
    openOnArrival?: boolean;
    shelf: Shelf;
  } = $props();

  let open = $state(false);
  let isOpen = $derived(open || forceOpen);

  $effect(() => {
    if (openOnArrival) {
      open = true;
    }
  });

  const reopen = (): void => {
    open = true;
  };

  const listenForArrival = (element: HTMLElement): (() => void) => {
    element.addEventListener(LEDGER_ARRIVAL_EVENT, reopen);
    return () => {
      element.removeEventListener(LEDGER_ARRIVAL_EVENT, reopen);
    };
  };
</script>

<ShelfHeading
  {count}
  expanded={isOpen}
  {explains}
  {level}
  {matchCount}
  onToggle={() => (open = !open)}
  {shelf}
/>
{#if isOpen || findable}
  <div
    hidden={isOpen ? undefined : "until-found"}
    onbeforematch={() => (open = true)}
    {@attach listenForArrival}
    transition:slide={{ duration: prefersReducedMotion.current ? 0 : 150 }}
  >
    {@render children()}
  </div>
{/if}
