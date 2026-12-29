<script lang="ts" generics="T">
  import type { Snippet } from "svelte";

  import ShelfGroups from "#lib/components/shelf-groups.svelte";
  import type { HeadingLevel } from "#lib/components/shelf-heading.svelte";
  import TrackerRowList from "#lib/components/tracker-row-list.svelte";
  import type { Shelf } from "#lib/engine/shelves.js";

  const DEFAULT_LEVEL = 3;

  /** A section's tracker rows, sorted onto shelves. */
  let {
    forceOpen = false,
    getKey,
    getShelf,
    isLeaving,
    items,
    level = DEFAULT_LEVEL,
    row,
    showEmpty = true,
  }: {
    forceOpen?: boolean;
    getKey: (item: T) => string;
    getShelf: (item: T) => Shelf | undefined;
    isLeaving?: (item: T) => boolean;
    items: readonly T[];
    level?: Exclude<HeadingLevel, 2>;
    row: Snippet<[T]>;
    showEmpty?: boolean;
  } = $props();
</script>

<ShelfGroups {forceOpen} {getKey} {getShelf} {isLeaving} {items} {level}>
  {#snippet group(members)}
    <TrackerRowList {getKey} items={members} {row} showEmpty={false} />
  {/snippet}
  {#snippet empty()}
    <TrackerRowList {getKey} items={[]} {row} {showEmpty} />
  {/snippet}
</ShelfGroups>
