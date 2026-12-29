<script lang="ts" generics="Item, Key">
  import type { Snippet } from "svelte";

  import SectionGroupItem from "#lib/components/section-group-item.svelte";
  import ShelfHeading from "#lib/components/shelf-heading.svelte";
  import { getCompletionScope } from "#lib/controllers/completion-scope.svelte.js";
  import type { SectionGrouping } from "#lib/controllers/section-grouping.svelte.js";
  import { SHELVES } from "#lib/engine/shelves.js";
  import type { Shelf } from "#lib/engine/shelves.js";
  import { captureFocusFallback } from "#lib/utils/focus-fallback.js";

  let {
    forceOpen = false,
    getKey,
    grouping,
    items,
    section,
  }: {
    /** Opens every fold for as long as it holds, as a search does. */
    forceOpen?: boolean;
    getKey: (item: Item) => Key;
    grouping: SectionGrouping<Key>;
    items: readonly Item[];
    section: Snippet<[Item]>;
  } = $props();

  type Entry =
    | { closed: boolean; item: Item; key: Key; kind: "section" }
    | { count: number; key: Shelf; kind: "heading" };

  const completionScope = getCompletionScope();
  // Folds reset on navigation, because this component does.
  const openShelves = $state<Record<Shelf, boolean>>({
    completed: false,
    notNow: false,
    todo: true,
  });

  // Everything's two copies drop the page-level headings, except Not now in the outstanding copy.
  const hasHeading = (shelf: Shelf): boolean => {
    if (!completionScope) {
      return true;
    }
    return !completionScope.completed && shelf === "notNow";
  };

  const sectionEntry = (item: Item, closed = false): Entry => ({
    closed,
    item,
    key: getKey(item),
    kind: "section",
  });

  const shelfEntries = (shelf: Shelf, members: readonly Item[]): Entry[] => {
    const heading = hasHeading(shelf);
    const closed = heading && !openShelves[shelf];
    return [
      ...(heading && members.length > 0
        ? [{ count: members.length, key: shelf, kind: "heading" as const }]
        : []),
      ...members.map((item) => sectionEntry(item, closed)),
    ];
  };

  // One keyed list, not several, so a section changing shelves is moved rather than remounted and
  // keeps its expansion & rendered rows.
  let entries = $derived.by((): Entry[] => {
    // Search labels the matching rows within each section. The full section's shelf can disagree.
    if (forceOpen || items.length < 2) {
      return items.map((item) => sectionEntry(item));
    }
    const onShelf = (shelf?: Shelf): Item[] =>
      items.filter((item) => grouping.shelfOf(getKey(item)) === shelf);
    return [
      ...SHELVES.flatMap((shelf) => shelfEntries(shelf, onShelf(shelf))),
      // Sections on no shelf render nothing, but stay mounted so they can report one later.
      ...onShelf().map((item) => sectionEntry(item)),
    ];
  });

  // Moving a node blurs whatever it contains, and a closed fold hides it, so focus is repaired.
  let restoreFocus: (() => Promise<void>) | undefined;

  $effect.pre(() => {
    void entries;
    restoreFocus = captureFocusFallback();
  });

  $effect(() => {
    void entries;
    const restore = restoreFocus;
    restoreFocus = undefined;
    if (restore) {
      void restore();
    }
  });
</script>

{#each entries as entry (entry.key)}
  {#if entry.kind === "heading"}
    {#if entry.key === "todo"}
      <ShelfHeading class="px-2" shelf="todo" />
    {:else}
      <ShelfHeading
        class="px-2"
        count={entry.count}
        expanded={openShelves[entry.key]}
        onToggle={() => {
          openShelves[entry.key] = !openShelves[entry.key];
        }}
        shelf={entry.key}
      />
    {/if}
  {:else}
    <SectionGroupItem closed={entry.closed} {grouping} key={entry.key}>
      {@render section(entry.item)}
    </SectionGroupItem>
  {/if}
{/each}
