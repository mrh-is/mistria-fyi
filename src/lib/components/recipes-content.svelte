<script lang="ts">
  import AllCompleted from "#lib/components/all-completed.svelte";
  import SectionGroups from "#lib/components/section-groups.svelte";
  import SpoilerGuardDialog from "#lib/components/spoiler-guard-dialog.svelte";
  import TrackerRowSection from "#lib/components/tracker-row-section.svelte";
  import TrackerRow from "#lib/components/tracker-row.svelte";
  import { createCheckOff } from "#lib/controllers/check-off.svelte.js";
  import { pageShelfFacts, registerPageSearch } from "#lib/controllers/page-search.svelte.js";
  import { createSectionGrouping } from "#lib/controllers/section-grouping.svelte.js";
  import { registerSourceFilters } from "#lib/controllers/source-filter-registration.svelte.js";
  import { trackerData, trackerIndex } from "#lib/data/index.js";
  import { getName, nameCollator } from "#lib/data/names.js";
  import { isCategoryComplete } from "#lib/engine/categories.js";
  import { recipePlacements } from "#lib/engine/projections/recipes.js";
  import { factKey } from "#lib/engine/provenance.js";
  import { countShelfRows, filteredCounts, rowShelf } from "#lib/engine/shelves.js";
  import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
  import { buildBaseSegmentLookups } from "#lib/sources/segment-lookups.js";
  import { computeSpoileredStoreIds } from "#lib/sources/spoilered-stores.js";
  import { itemSprite } from "#lib/sprites/sprite-url.js";
  import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
  import { userState } from "#lib/stores/user-state.svelte.js";
  import type { Source } from "#lib/types/acquisition.js";
  import type { LocaleCode } from "#lib/types/locale.js";
  import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";
  import type { VisibilityCondition } from "#lib/types/visibility.js";
  import { matchesName } from "#lib/utils/name-match.js";

  let { locale }: { locale: LocaleCode } = $props();

  const sectionGrouping = createSectionGrouping<string>();
  const checkOff = createCheckOff<RecipeId, string>({
    category: "recipes",
    grouping: sectionGrouping,
    isCompleted: (id) => userState.state.progress.almanacRecipes.has(id),
    toggle: (id) => {
      userState.toggleAlmanacRecipe(id);
    },
  });

  let spoileredStoreIds = $derived(computeSpoileredStoreIds(userState.progressionState));

  // The current recipe condition is added when each tree is built.
  let baseSegmentLookups = $derived(buildBaseSegmentLookups(spoileredStoreIds, locale));

  interface RecipeEntry {
    id: RecipeId;
    itemId: ItemId;
    name: string;
    sources: readonly Source[];
    spoilered: boolean;
    visibility?: VisibilityCondition;
  }

  let recipesByCategory = $derived.by(() =>
    recipePlacements().map(({ categoryId, recipes }) => {
      const entries = recipes.map(({ itemId, recipeId }): RecipeEntry => {
        const recipe = trackerData.recipes[recipeId];
        return {
          id: recipeId,
          itemId,
          name: getName("items", itemId, locale),
          sources: recipe.sources,
          spoilered: !isConditionVisible(recipe.visibility, userState.progressionState),
          visibility: recipe.visibility,
        };
      });
      entries.sort((left, right) => nameCollator(locale).compare(left.name, right.name));
      return { entries, id: categoryId, name: getName("ui", categoryId, locale) };
    }),
  );

  let nameFilter = $derived(toolbarState.searchQuery);

  registerSourceFilters("recipes", () => trackerIndex.categorySourceTypes.recipes);

  const isAllComplete = (): boolean => isCategoryComplete("recipes", userState.progressContext);

  const matchesFilter = (entry: RecipeEntry): boolean => {
    if (!nameFilter) {
      return true;
    }
    if (entry.spoilered) {
      return false;
    }
    return matchesName(entry.name, nameFilter, locale);
  };

  const isRecipeCompleted = (id: RecipeId): boolean =>
    userState.state.progress.almanacRecipes.has(id);

  /** Each group's rows: `namedEntries` match the search, & `filteredEntries` also pass the filters. */
  let groupViews = $derived(
    recipesByCategory.map((group) => {
      const facts = group.entries.map((entry) => ({
        ...entry,
        ...pageShelfFacts(entry, isRecipeCompleted(entry.id)),
      }));
      const namedEntries = facts.filter((entry) => matchesFilter(entry));
      return {
        filteredEntries: namedEntries.filter(({ shown }) => shown),
        group,
        namedEntries,
        progress: countShelfRows(facts),
      };
    }),
  );

  // A recipe can sit in several groups, but it's still one match.
  registerPageSearch(() => {
    const named = groupViews.flatMap((view) => view.namedEntries);
    const rows = [...new Map(named.map((entry) => [entry.id, entry])).values()];
    return {
      filtered: filteredCounts(rows),
      visible: rows.filter(({ shown }) => shown).length,
    };
  });
</script>

<SpoilerGuardDialog guard={checkOff.guard} />

<SectionGroups
  forceOpen={!!nameFilter}
  getKey={(view) => view.group.id}
  grouping={sectionGrouping}
  items={groupViews}
>
  {#snippet section({ filteredEntries, group, progress })}
    {#if !nameFilter || filteredEntries.length > 0}
      <TrackerRowSection
        {locale}
        forceOpen={!!nameFilter}
        name={group.name}
        reportCategory="recipe-category"
        reportEntityId={group.id}
        {progress}
        forceShelvesOpen={!!nameFilter}
        getKey={(entry) => entry.id}
        getShelf={rowShelf}
        isLeaving={(entry) => checkOff.isLeaving(entry.id)}
        items={filteredEntries}
      >
        {#snippet row(entry)}
          <TrackerRow
            fact={factKey("almanacRecipes", entry.id)}
            display={checkOff.rowDisplay(entry.id, entry.visibility)}
            segmentLookups={{ ...baseSegmentLookups, entityVisibility: entry.visibility }}
            name={entry.name}
            reportCategory="recipe"
            reportEntityId={entry.id}
            sources={entry.sources}
            sprite={itemSprite(entry.itemId)}
            spriteClass="text-(--color-category-recipes)"
            onToggle={(covered) => {
              checkOff.onToggle(
                {
                  id: entry.id,
                  name: entry.name,
                  sectionChecks: [
                    () =>
                      group.entries.every((candidate) =>
                        userState.state.progress.almanacRecipes.has(candidate.id),
                      ),
                  ],
                  sectionKey: group.id,
                  visibility: entry.visibility,
                },
                covered,
              );
            }}
          />
        {/snippet}
      </TrackerRowSection>
    {/if}
  {/snippet}
</SectionGroups>

<AllCompleted isAllCompleted={isAllComplete()} />
