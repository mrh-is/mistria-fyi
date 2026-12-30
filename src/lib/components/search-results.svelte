<script lang="ts">
  import { untrack } from "svelte";
  import type { Attachment } from "svelte/attachments";

  import { Icon } from "#lib/components/icon/index.js";
  import TrackerRow from "#lib/components/tracker-row.svelte";
  import VillagerSearchResult from "#lib/components/villager-search-result.svelte";
  import { createRowReveal } from "#lib/controllers/row-reveal.svelte.js";
  import { categoryColor, categoryNameForKey } from "#lib/data/categories.js";
  import { trackerData } from "#lib/data/index.js";
  import { NAME_CHUNKS, hasNames, loadNames } from "#lib/data/names.js";
  import { showQuestToast, showUndoToast } from "#lib/effects/undo-toast.js";
  import type { SearchCategoryKey } from "#lib/engine/categories.js";
  import { factKey } from "#lib/engine/provenance.js";
  import { searchAllCategories } from "#lib/engine/search.js";
  import type { SearchResult } from "#lib/engine/search.js";
  import type { ReportCategory } from "#lib/feedback/types.js";
  import { hasAcquisitionUi, loadAcquisitionUi } from "#lib/i18n/acquisition-ui.js";
  import plural from "#lib/i18n/catalogs/plural.js";
  import { buildBaseSegmentLookups } from "#lib/sources/segment-lookups.js";
  import { computeSpoileredStoreIds } from "#lib/sources/spoilered-stores.js";
  import { itemSprite } from "#lib/sprites/sprite-url.js";
  import { userState } from "#lib/stores/user-state.svelte.js";
  import type { Source } from "#lib/types/acquisition.js";
  import type { LocaleCode } from "#lib/types/locale.js";
  import type {
    AnimalId,
    AnimalVariantId,
    CosmeticId,
    ItemId,
    MountAppearanceId,
    PerkId,
    PetCosmeticSetId,
    PetSkinId,
    QuestId,
    RecipeId,
    VillagerId,
  } from "#lib/types/tracker-data.js";
  import { hasKey } from "#lib/utils/record.js";
  import { trackerRowDisplay } from "#lib/utils/row-display.js";

  let { locale, query }: { locale: LocaleCode; query: string } = $props();

  const hasSearchCopy = (searchLocale: LocaleCode): boolean =>
    hasNames(searchLocale, NAME_CHUNKS) &&
    hasNames("en", NAME_CHUNKS) &&
    hasAcquisitionUi(searchLocale) &&
    hasAcquisitionUi("en");

  // Search matches game names and item variants in both the current locale and English.
  // Wait for both before projecting results. Seed from the cache to avoid a loading flash
  // when reopening search.
  let readyLocale = $state<LocaleCode | undefined>(
    untrack(() => (hasSearchCopy(locale) ? locale : undefined)),
  );
  let searchLoadError = $state(false);
  let retryToken = $state(0);
  let searchReady = $derived(readyLocale === locale);

  const retrySearchLoad = (): void => {
    retryToken += 1;
  };

  $effect(() => {
    const targetLocale = locale;
    // Referenced only to make the effect re-run on retry; the value itself is unused.
    void retryToken;

    searchLoadError = false;
    if (hasSearchCopy(targetLocale)) {
      readyLocale = targetLocale;
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        await Promise.all([
          loadNames(targetLocale, NAME_CHUNKS),
          loadNames("en", NAME_CHUNKS),
          loadAcquisitionUi(targetLocale),
          loadAcquisitionUi("en"),
        ]);
      } catch {
        if (!cancelled) {
          searchLoadError = true;
        }
        return;
      }
      if (!cancelled) {
        readyLocale = targetLocale;
      }
    })();
    return () => {
      cancelled = true;
    };
  });

  let results = $derived(
    searchAllCategories(query, {
      availabilityState: userState.progressContext.progressionState,
      completed: userState.state.progress,
      locale,
      progressionState: userState.progressionState,
      worldState: userState.state.worldState,
    }),
  );

  // The same timed reveal as category lists: all matches arrive without scrolling or a button.
  // Gate the total too, so creating the controller cannot read names before their chunks load.
  const reveal = createRowReveal(
    () => (searchReady ? results.length : 0),
    () => `${locale}:${query}`,
  );
  let shown = $derived(results.slice(0, reveal.count));

  const measureRows: Attachment<HTMLElement> = (list) => {
    const observer = new ResizeObserver(() => {
      const reserve = list.querySelector("[data-search-result-reserve]");
      const listBox = list.getBoundingClientRect();
      const rowsEnd = reserve ? reserve.getBoundingClientRect().top : listBox.bottom;
      reveal.measure(rowsEnd - listBox.top);
    });
    observer.observe(list);
    return () => {
      observer.disconnect();
    };
  };

  let spoileredStoreIds = $derived(computeSpoileredStoreIds(userState.progressionState));

  let baseLookups = $derived(buildBaseSegmentLookups(spoileredStoreIds, locale));

  const getSources = (result: SearchResult): readonly Source[] => {
    if (result.category === "almanac" || result.category === "museum") {
      return trackerData.items[result.id as ItemId].sources;
    }
    if (result.category === "cosmetics") {
      return trackerData.cosmetics[result.id as CosmeticId].sources;
    }
    if (result.category === "recipes") {
      return trackerData.recipes[result.id as RecipeId].sources;
    }
    return [];
  };

  const handleQuestToggle = (result: SearchResult): void => {
    const questId = result.id as QuestId;
    const completion = userState.completeQuestWithRecipes(questId);
    if (!completion) {
      return;
    }
    const newState = userState.state.progress.questStates[questId] ?? "none";
    showQuestToast(result.name, newState, {
      locale,
      newlyAdded: completion.newlyAdded,
      onUndo: () => {
        userState.undoQuestWithRecipes(questId, completion);
      },
    });
  };

  /** The progress field for each kind that {@link TOGGLE_ANIMAL_KIND} toggles. */
  const ANIMAL_KIND_FIELDS = {
    "mount-appearance": "mountAppearances",
    "mount-perk": "unlockedPerks",
    "pet-cosmetic": "petCosmetics",
    "pet-skin": "petSkins",
  } as const;

  const animalFact = (result: SearchResult): string => {
    const [kind, id] = result.id.split(":");
    return hasKey(ANIMAL_KIND_FIELDS, kind)
      ? factKey(ANIMAL_KIND_FIELDS[kind], id)
      : factKey(result.fullName ? "animalCosmetics" : "animals", kind, id);
  };

  /** The `factKey` a result toggles, mirroring {@link toggleResult}. */
  const resultFact = (result: SearchResult): string => {
    switch (result.category) {
      case "almanac": {
        return factKey("almanac", result.id);
      }
      case "animals": {
        return animalFact(result);
      }
      case "cosmetics": {
        return factKey("cosmetics", result.id);
      }
      case "museum": {
        return factKey("museum", result.id);
      }
      case "quests": {
        return factKey("questStates", result.id);
      }
      case "recipes": {
        return factKey("almanacRecipes", result.id);
      }
      case "villagers": {
        return factKey("villagerRelationships", result.id);
      }
    }
  };

  /** Toggles for the results listed under animals that aren't an animal's variant or cosmetic. */
  const TOGGLE_ANIMAL_KIND: Partial<Record<string, (id: string) => void>> = {
    "mount-appearance": (id) => {
      userState.toggleMountAppearance(id as MountAppearanceId);
    },
    "mount-perk": (id) => {
      userState.togglePerk(id as PerkId);
    },
    "pet-cosmetic": (id) => {
      userState.togglePetCosmetic(id as PetCosmeticSetId);
    },
    "pet-skin": (id) => {
      userState.togglePetSkin(id as PetSkinId);
    },
  };

  const toggleAnimalResult = (result: SearchResult): void => {
    const [kind, id] = result.id.split(":");
    const toggleKind = TOGGLE_ANIMAL_KIND[kind];
    if (toggleKind) {
      toggleKind(id);
    } else if (result.fullName) {
      userState.toggleAnimalCosmetic(kind as AnimalId, id as CosmeticId);
    } else {
      userState.toggleAnimalVariant(kind as AnimalId, id as AnimalVariantId);
    }
  };

  /** How each category's result toggles, keyed so a new searchable category can't be left out. */
  const TOGGLE_RESULT: Record<SearchCategoryKey, (result: SearchResult) => void> = {
    almanac: (result) => {
      userState.toggleAlmanacItem(result.id as never);
    },
    animals: toggleAnimalResult,
    cosmetics: (result) => {
      userState.toggleCosmetic(result.id as never);
    },
    museum: (result) => {
      userState.toggleMuseumItem(result.id as ItemId);
    },
    // Quest results route through handleQuestToggle before reaching this table.
    quests: () => {},
    recipes: (result) => {
      userState.toggleAlmanacRecipe(result.id as RecipeId);
    },
    // Villager results render as links to their records, never as toggles.
    villagers: () => {},
  };

  const toggleResult = (result: SearchResult): void => {
    TOGGLE_RESULT[result.category](result);
  };

  /** Search results report under the stable key of their row's own category, not a localized name. */
  const SEARCH_REPORT_CATEGORY = {
    almanac: "almanac-item",
    animals: "animal",
    cosmetics: "cosmetic",
    museum: "museum-item",
    quests: "quest",
    recipes: "recipe",
    villagers: "villager",
  } as const satisfies Record<SearchCategoryKey, ReportCategory>;
</script>

{#if searchLoadError}
  <div class="search-results__error" role="alert">
    <p>We couldn’t load search. Check that you’re online, then try again.</p>
    <button type="button" onclick={retrySearchLoad}>
      <!-- @wc-context: action retry -->Try again
    </button>
  </div>
{:else if !searchReady}
  <p class="search-results__loading" role="status" aria-live="polite">Loading search…</p>
{:else}
  <div class="search-results" data-tracker-list>
    <p class="search-results__count">
      {plural(results.length, [`${results.length} result`, `${results.length} results`])}
    </p>
    <p class="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {results.length === 0
        ? "No items found"
        : plural(results.length, [`${results.length} result`, `${results.length} results`])}
    </p>

    <div
      class="search-results__rows"
      aria-busy={reveal.count < results.length}
      {@attach measureRows}
    >
      {#each shown as result (result.category + result.id)}
        {const label = $derived(result.fullName ?? result.name)}
        <div class="search-result">
          <!-- Each row takes its category's accent, as under its category page's layout, so a
             pictured row's silhouette has that page's tint. -->
          <div class="min-w-0 flex-1" style="--primary: {categoryColor(result.category)}">
            {#if result.category === "villagers"}
              <VillagerSearchResult
                completed={result.completed}
                id={result.id as VillagerId}
                name={label}
              />
            {:else}
              <TrackerRow
                fact={resultFact(result)}
                display={trackerRowDisplay({
                  completed: result.completed,
                  dimmed: !result.available,
                })}
                segmentLookups={baseLookups}
                name={result.detail ? `${label} ${result.detail}` : label}
                subtitle={result.subtitle}
                variant={result.category === "almanac" ? result.subtitle : undefined}
                reportCategory={SEARCH_REPORT_CATEGORY[result.category]}
                reportEntityId={result.id}
                sources={getSources(result)}
                sprite={result.sprite ? itemSprite(result.sprite) : undefined}
                onToggle={() => {
                  if (result.category === "quests") {
                    handleQuestToggle(result);
                  } else {
                    toggleResult(result);
                    showUndoToast(result.name, !result.completed, {
                      onUndo: () => {
                        toggleResult(result);
                      },
                    });
                  }
                }}
              />
            {/if}
          </div>
          <span
            class="search-result__category"
            style="--result-category-color: var(--color-category-{result.category}, var(--color-ink-muted))"
          >
            <Icon.Category
              category={result.category}
              class="search-result__category-icon"
              aria-hidden="true"
              size={16}
            />
            <span class="search-result__category-name">
              {categoryNameForKey(result.category, locale)}
            </span>
          </span>
        </div>
      {/each}
      {#if reveal.reservedHeight > 0}
        <div
          aria-hidden="true"
          data-search-result-reserve
          style:block-size="{reveal.reservedHeight}px"
        ></div>
      {/if}
    </div>

    {#if results.length === 0}
      <p class="search-results__empty">No items found</p>
    {/if}
  </div>
{/if}

<style>
  .search-results,
  .search-results__rows {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .search-results__count {
    margin-bottom: 3px;
    color: var(--color-ink-muted);
    font-family: var(--font-data);
    font-size: var(--text-2xs);
  }

  .search-result {
    /* Keep every row in the DOM, while the browser skips offscreen layout & paint. The
       estimate is one touch row; `auto` remembers each row's actual height once visited. */
    content-visibility: auto;
    contain-intrinsic-block-size: auto 48px;
    display: flex;
    align-items: center;
    gap: 8px;
  }

  .search-result > div {
    min-width: 0;
    flex: 1;
  }

  .search-result__category {
    min-width: 76px;
    flex-shrink: 0;
    padding: 4px 11px 4px 9px;
    color: var(--color-ink);
    border-left: 2px solid var(--result-category-color);
    background: color-mix(in srgb, var(--result-category-color) 9%, var(--color-paper));
    clip-path: polygon(0 0, 100% 0, calc(100% - 5px) 50%, 100% 100%, 0 100%);
    font-family: var(--font-annotation);
    font-size: var(--text-3xs);
    text-align: center;
  }

  .search-results__loading,
  .search-results__empty,
  .search-results__error {
    padding: 32px 0;
    color: var(--color-ink-muted);
    font-family: var(--font-body);
    font-size: var(--text-base);
    text-align: center;
  }

  .search-results__error {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }

  .search-results__error button {
    padding: 6px 16px;
    color: var(--color-ink);
    border: 1px solid var(--color-ink-muted);
    border-radius: var(--radius-lg);
    background: transparent;
    font-family: var(--font-body);
    font-size: var(--text-sm);
    cursor: pointer;
  }

  .search-results__error button:hover {
    background: color-mix(in srgb, var(--color-ink) 6%, transparent);
  }

  .search-result__category :global(.search-result__category-icon) {
    display: none;
  }

  /* Phones get the category's icon in place of its name, which crowds the row; the name stays
     in the accessibility tree as the tag's text. */
  @media (max-width: 480px) {
    .search-result__category {
      display: flex;
      min-width: 0;
      align-items: center;
      justify-content: center;
      padding: 6px 11px 6px 7px;
    }

    .search-result__category :global(.search-result__category-icon) {
      display: block;
      flex-shrink: 0;
    }

    .search-result__category-name {
      position: absolute;
      overflow: hidden;
      width: 1px;
      height: 1px;
      padding: 0;
      margin: -1px;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
</style>
