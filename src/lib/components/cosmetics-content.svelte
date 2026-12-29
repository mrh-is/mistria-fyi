<script lang="ts">
  import AllCompleted from "#lib/components/all-completed.svelte";
  import ExpandableSection from "#lib/components/expandable-section.svelte";
  import SectionGroups from "#lib/components/section-groups.svelte";
  import ShelfRows from "#lib/components/shelf-rows.svelte";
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
  import type { CategoryProgress } from "#lib/engine/progress.js";
  import { factKey } from "#lib/engine/provenance.js";
  import { countShelfRows, filteredCounts, rowShelf } from "#lib/engine/shelves.js";
  import type { ShelfRow } from "#lib/engine/shelves.js";
  import { isConditionVisible } from "#lib/engine/visibility/conditions.js";
  import { buildBaseSegmentLookups } from "#lib/sources/segment-lookups.js";
  import { computeSpoileredStoreIds } from "#lib/sources/spoilered-stores.js";
  import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
  import { userState } from "#lib/stores/user-state.svelte.js";
  import type { Source } from "#lib/types/acquisition.js";
  import type { LocaleCode } from "#lib/types/locale.js";
  import type { CosmeticId, CosmeticSlot } from "#lib/types/tracker-data.js";
  import type { VisibilityCondition } from "#lib/types/visibility.js";
  import { matchesName } from "#lib/utils/name-match.js";
  import { recordEntries } from "#lib/utils/record.js";

  let { locale }: { locale: LocaleCode } = $props();

  interface CosmeticEntry {
    id: CosmeticId;
    name: string;
    sources: readonly Source[];
    visibility?: VisibilityCondition;
  }

  const sectionGrouping = createSectionGrouping<CosmeticSlot>();
  // Cosmetics rows don't animate out of their shelf when completed, unlike the other pages.
  const checkOff = createCheckOff<CosmeticId, CosmeticSlot>({
    animateLeaving: false,
    category: "cosmetics",
    grouping: sectionGrouping,
    isCompleted: (id) => userState.state.progress.cosmetics.has(id),
    toggle: (id) => {
      userState.toggleCosmetic(id);
    },
  });

  let spoileredStoreIds = $derived(computeSpoileredStoreIds(userState.progressionState));

  let baseLookups = $derived(buildBaseSegmentLookups(spoileredStoreIds, locale));

  interface SlotGroup {
    /** The game's own heading when the slot has one sub-category; MFG's otherwise. */
    name: string;
    /** Whether the wardrobe menu splits this slot, and so whether sub-category headings render. */
    nested: boolean;
    slot: CosmeticSlot;
    subCategories: { cosmetics: CosmeticEntry[]; key: string; name: string }[];
  }

  const isCosmeticsComplete = (): boolean =>
    isCategoryComplete("cosmetics", userState.progressContext);

  const isSlotComplete = (items: CosmeticEntry[]): boolean =>
    items.every((cosmetic) => userState.state.progress.cosmetics.has(cosmetic.id));

  /**
   * The game's wardrobe slots have no text labels (they're icon tabs), so MFG names the split
   * ones itself; a slot with a single sub-category borrows that sub-category's game label.
   */
  const slotLabels: Partial<Record<CosmeticSlot, () => string>> = {
    back: () => "Back",
    bottom: () => "Bottoms",
    face_gear: () => "Face gear",
    feet: () => "Shoes",
    hair: () => "Hair",
    head_gear: () => "Head gear",
    top: () => "Tops",
  };

  /** A slot's own heading, or its only sub-category's name. */
  const groupName = (slot: CosmeticSlot, subCategories: readonly string[]): string => {
    if (subCategories.length <= 1) {
      return getName("cosmetics/subcategories", subCategories[0], locale);
    }
    const label = slotLabels[slot];
    if (!label) {
      throw new Error(`Cosmetic slot "${slot}" has sub-categories but no heading message`);
    }
    return label();
  };

  let groups = $derived((): SlotGroup[] => {
    const bySlot: Partial<Record<CosmeticSlot, Partial<Record<string, CosmeticEntry[]>>>> = {};
    for (const [id, cosmetic] of recordEntries(trackerData.cosmetics)) {
      ((bySlot[cosmetic.slot] ??= {})[cosmetic.subCategory] ??= []).push({
        id,
        name: getName("cosmetics", id, locale),
        sources: cosmetic.sources,
        visibility: cosmetic.visibility,
      });
    }
    return recordEntries(trackerData.cosmeticSlots).flatMap(([slot, { subCategories }]) => {
      const cosmeticsBySubCategory = bySlot[slot];
      if (!cosmeticsBySubCategory) {
        return [];
      }
      const name = groupName(slot, subCategories);
      const groupSubCategories = subCategories.flatMap((key) => {
        const cosmetics = cosmeticsBySubCategory[key];
        if (!cosmetics) {
          return [];
        }
        cosmetics.sort((left, right) => nameCollator(locale).compare(left.name, right.name));
        return [{ cosmetics, key, name: getName("cosmetics/subcategories", key, locale) }];
      });
      return [{ name, nested: subCategories.length > 1, slot, subCategories: groupSubCategories }];
    });
  });

  registerSourceFilters("cosmetics", () => trackerIndex.categorySourceTypes.cosmetics);

  let nameFilter = $derived(toolbarState.searchQuery);

  const matchesSearch = (cosmetic: CosmeticEntry): boolean => {
    if (!nameFilter) {
      return true;
    }
    if (!isConditionVisible(cosmetic.visibility, userState.progressionState)) {
      return false;
    }
    return matchesName(cosmetic.name, nameFilter, locale);
  };

  const cosmeticFacts = (cosmetic: CosmeticEntry): ShelfRow =>
    pageShelfFacts(cosmetic, userState.state.progress.cosmetics.has(cosmetic.id));

  const isVisible = (cosmetic: CosmeticEntry): boolean =>
    matchesSearch(cosmetic) && toolbarState.matchesSourceFilters(cosmetic.sources);

  const cosmeticsProgress = (cosmetics: CosmeticEntry[]): CategoryProgress =>
    countShelfRows(cosmetics.map((cosmetic) => cosmeticFacts(cosmetic)));

  registerPageSearch(() => {
    const cosmetics = groups().flatMap(({ subCategories }) =>
      subCategories.flatMap((subCategory) => subCategory.cosmetics),
    );
    return {
      filtered: filteredCounts(
        cosmetics
          .filter((cosmetic) => matchesSearch(cosmetic))
          .map((cosmetic) => cosmeticFacts(cosmetic)),
      ),
      visible: cosmetics.filter((cosmetic) => isVisible(cosmetic)).length,
    };
  });
</script>

<SpoilerGuardDialog guard={checkOff.guard} />

<SectionGroups
  forceOpen={!!nameFilter}
  getKey={(group) => group.slot}
  grouping={sectionGrouping}
  items={groups()}
>
  {#snippet section({ name, nested, slot, subCategories })}
    {const allInSlot = $derived(subCategories.flatMap(({ cosmetics }) => cosmetics))}
    {const slotProgress = $derived(cosmeticsProgress(allInSlot))}
    {const visibleInSlot = $derived(allInSlot.filter(isVisible))}
    {#snippet cosmeticRow(cosmetic: CosmeticEntry)}
      <TrackerRow
        fact={factKey("cosmetics", cosmetic.id)}
        display={checkOff.rowDisplay(cosmetic.id, cosmetic.visibility)}
        segmentLookups={{ ...baseLookups, entityVisibility: cosmetic.visibility }}
        name={cosmetic.name}
        reportCategory="cosmetic"
        reportEntityId={cosmetic.id}
        sources={cosmetic.sources}
        onToggle={(covered) => {
          checkOff.onToggle(
            {
              id: cosmetic.id,
              name: getName("cosmetics", cosmetic.id, locale),
              sectionChecks: [() => isSlotComplete(allInSlot)],
              sectionKey: slot,
              visibility: cosmetic.visibility,
            },
            covered,
          );
        }}
      />
    {/snippet}
    {#if !nameFilter || visibleInSlot.length > 0}
      <ExpandableSection
        {locale}
        forceOpen={!!nameFilter}
        {name}
        progress={slotProgress}
        reportCategory="cosmetic-slot"
        reportEntityId={slot}
      >
        {#each
          subCategories as { cosmetics, key: subCategory, name: subCategoryName } (subCategory)
        }
          {const visibleCosmetics = $derived(cosmetics.filter(isVisible))}
          {#if visibleCosmetics.length > 0}
            {#if nested}
              <TrackerRowSection
                {locale}
                depth={1}
                forceOpen={!!nameFilter}
                name={subCategoryName}
                progress={cosmeticsProgress(cosmetics)}
                reportCategory="cosmetic"
                reportEntityId={`${slot}:${subCategory}`}
                forceShelvesOpen={!!nameFilter}
                getKey={(cosmetic) => cosmetic.id}
                getShelf={(cosmetic) => rowShelf(cosmeticFacts(cosmetic))}
                items={visibleCosmetics}
                row={cosmeticRow}
                showEmpty={false}
              />
            {:else}
              <ShelfRows
                forceOpen={!!nameFilter}
                getKey={(cosmetic) => cosmetic.id}
                getShelf={(cosmetic) => rowShelf(cosmeticFacts(cosmetic))}
                items={visibleCosmetics}
                row={cosmeticRow}
                showEmpty={false}
              />
            {/if}
          {/if}
        {/each}
      </ExpandableSection>
    {/if}
  {/snippet}
</SectionGroups>

<AllCompleted isAllCompleted={isCosmeticsComplete()} />
