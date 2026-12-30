<script lang="ts">
  import { page } from "$app/state";

  import CategoryCard from "#lib/components/category-card.svelte";
  import ShelfHeading from "#lib/components/shelf-heading.svelte";
  import { sortCategoryKeysByName } from "#lib/data/categories.js";
  import { CATEGORY_KEYS } from "#lib/engine/categories.js";
  import type { AllProgress } from "#lib/engine/categories.js";
  import { SHELVES, progressShelf } from "#lib/engine/shelves.js";
  import { shelfLabel } from "#lib/presentation/shelves.js";
  import { formatNumber } from "#lib/utils/format.js";

  let { progress }: { progress: AllProgress } = $props();

  /** Room for a four-digit count, so the columns rarely shift. */
  const MIN_COUNT_DIGITS = 4;

  // Both groups share number columns so grouped counts fit and every slash stays aligned.
  let countWidth = $derived(
    Math.max(
      MIN_COUNT_DIGITS,
      ...CATEGORY_KEYS.flatMap((key) => {
        const { completed, total } = progress[key];
        return [completed, total].map((count) => formatNumber(count, page.data.locale).length);
      }),
    ),
  );

  let shelves = $derived(
    SHELVES.map((shelf) => ({
      keys: sortCategoryKeysByName(
        CATEGORY_KEYS.filter((key) => progressShelf(progress[key]) === shelf),
        page.data.locale,
      ),
      shelf,
    })).filter(({ keys }) => keys.length > 0),
  );
</script>

<!-- Home is the index, so every shelf stays open. -->
<div class="flex flex-col gap-5" style="--category-count-width: {countWidth}ch">
  {#each shelves as { keys, shelf } (shelf)}
    <section class="flex flex-col gap-2">
      <ShelfHeading class="px-1" {shelf} --shelf-heading-info-accent="var(--color-home-accent)" />
      <ul class="flex flex-col gap-1.5" aria-label={`${shelfLabel(shelf)} categories`}>
        {#each keys as key (key)}
          <li><CategoryCard {key} progress={progress[key]} quiet={shelf === "notNow"} /></li>
        {/each}
      </ul>
    </section>
  {/each}
</div>
