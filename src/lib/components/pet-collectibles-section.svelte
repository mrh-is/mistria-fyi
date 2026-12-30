<script lang="ts">
  import ExpandableSection from "#lib/components/expandable-section.svelte";
  import ShelfRows from "#lib/components/shelf-rows.svelte";
  import TrackerRow from "#lib/components/tracker-row.svelte";
  import { celebrateProgress } from "#lib/controllers/celebration.js";
  import { pageShelfFacts, registerPageSearch } from "#lib/controllers/page-search.svelte.js";
  import { getSectionGroupItem } from "#lib/controllers/section-grouping.svelte.js";
  import { trackerData } from "#lib/data/index.js";
  import { getName, nameCollator } from "#lib/data/names.js";
  import { showUndoToast } from "#lib/effects/undo-toast.js";
  import { factKey } from "#lib/engine/provenance.js";
  import { countShelfRows, filteredCounts, rowShelf } from "#lib/engine/shelves.js";
  import { buildBaseSegmentLookups } from "#lib/sources/segment-lookups.js";
  import { computeSpoileredStoreIds } from "#lib/sources/spoilered-stores.js";
  import { toolbarState } from "#lib/stores/toolbar-state.svelte.js";
  import { userState } from "#lib/stores/user-state.svelte.js";
  import type { LocaleCode } from "#lib/types/locale.js";
  import type { PetCosmeticSetId, PetSkinId } from "#lib/types/tracker-data.js";
  import { matchesName } from "#lib/utils/name-match.js";
  import { trackerRowDisplay } from "#lib/utils/row-display.js";

  let {
    collection,
    locale,
  }: {
    /** Each collection is its own section, so the page can group it on its own. */
    collection: "cosmetics" | "skins";
    locale: LocaleCode;
  } = $props();

  const sectionGroupItem = getSectionGroupItem();

  let spoileredStoreIds = $derived(computeSpoileredStoreIds(userState.progressionState));

  let baseLookups = $derived(buildBaseSegmentLookups(spoileredStoreIds, locale));

  let petCosmeticEntries = $derived(
    Object.entries(trackerData.pets.cosmetics)
      .map(([id, { sources }]) =>
        Object.assign(
          pageShelfFacts(
            { sources },
            userState.state.progress.petCosmetics.has(id as PetCosmeticSetId),
          ),
          {
            id: id as PetCosmeticSetId,
            name: getName("pets/cosmetic_sets", id as PetCosmeticSetId, locale),
            sources,
          },
        ),
      )
      .toSorted((left, right) => nameCollator(locale).compare(left.name, right.name)),
  );

  let petSkinEntries = $derived(
    Object.entries(trackerData.pets.skins)
      .map(([id, { sources }]) =>
        Object.assign(
          pageShelfFacts({ sources }, userState.state.progress.petSkins.has(id as PetSkinId)),
          { id: id as PetSkinId, name: getName("pets/skins", id as PetSkinId, locale), sources },
        ),
      )
      .toSorted((left, right) => nameCollator(locale).compare(left.name, right.name)),
  );

  let nameFilter = $derived(toolbarState.searchQuery);

  const matchesSearch = ({ name }: { name: string }): boolean =>
    matchesName(name, nameFilter, locale);

  let cosmeticProgress = $derived(countShelfRows(petCosmeticEntries));
  let skinProgress = $derived(countShelfRows(petSkinEntries));

  let visibleCosmeticEntries = $derived(
    petCosmeticEntries.filter((entry) => entry.shown && matchesSearch(entry)),
  );
  let visibleSkinEntries = $derived(
    petSkinEntries.filter((entry) => entry.shown && matchesSearch(entry)),
  );

  registerPageSearch(() => {
    const isCosmetics = collection === "cosmetics";
    const named = (isCosmetics ? petCosmeticEntries : petSkinEntries).filter((entry) =>
      matchesSearch(entry),
    );
    return {
      filtered: filteredCounts(named),
      visible: (isCosmetics ? visibleCosmeticEntries : visibleSkinEntries).length,
    };
  });

  const arePetsComplete = (): boolean =>
    petCosmeticEntries.every((entry) => userState.state.progress.petCosmetics.has(entry.id)) &&
    petSkinEntries.every((entry) => userState.state.progress.petSkins.has(entry.id));
</script>

{#if collection === "cosmetics" && (!nameFilter || visibleCosmeticEntries.length > 0)}
  <ExpandableSection
    {locale}
    forceOpen={!!nameFilter}
    name="Pet cosmetics"
    progress={cosmeticProgress}
    reportCategory="pet-cosmetics"
  >
    <ShelfRows
      forceOpen={!!nameFilter}
      getKey={(entry) => entry.id}
      getShelf={rowShelf}
      items={visibleCosmeticEntries}
    >
      {#snippet row(entry)}
        <TrackerRow
          fact={factKey("petCosmetics", entry.id)}
          display={trackerRowDisplay({
            completed: userState.state.progress.petCosmetics.has(entry.id),
          })}
          segmentLookups={baseLookups}
          name={entry.name}
          reportCategory="pet-cosmetic"
          reportEntityId={entry.id}
          sources={entry.sources}
          onToggle={() => {
            sectionGroupItem?.hold();
            celebrateProgress(
              "animals",
              () => {
                userState.togglePetCosmetic(entry.id);
              },
              [arePetsComplete],
            );
            const completed = userState.state.progress.petCosmetics.has(entry.id);
            showUndoToast(entry.name, completed, {
              onUndo: () => {
                userState.togglePetCosmetic(entry.id);
              },
            });
          }}
        />
      {/snippet}
    </ShelfRows>
  </ExpandableSection>
{/if}

{#if collection === "skins" && (!nameFilter || visibleSkinEntries.length > 0)}
  <ExpandableSection
    {locale}
    forceOpen={!!nameFilter}
    name="Pet skins"
    progress={skinProgress}
    reportCategory="pet-skins"
  >
    <ShelfRows
      forceOpen={!!nameFilter}
      getKey={(entry) => entry.id}
      getShelf={rowShelf}
      items={visibleSkinEntries}
    >
      {#snippet row(entry)}
        <TrackerRow
          fact={factKey("petSkins", entry.id)}
          display={trackerRowDisplay({
            completed: userState.state.progress.petSkins.has(entry.id),
          })}
          segmentLookups={baseLookups}
          name={entry.name}
          reportCategory="pet-skin"
          reportEntityId={entry.id}
          sources={entry.sources}
          onToggle={() => {
            sectionGroupItem?.hold();
            celebrateProgress(
              "animals",
              () => {
                userState.togglePetSkin(entry.id);
              },
              [arePetsComplete],
            );
            const completed = userState.state.progress.petSkins.has(entry.id);
            showUndoToast(entry.name, completed, {
              onUndo: () => {
                userState.togglePetSkin(entry.id);
              },
            });
          }}
        />
      {/snippet}
    </ShelfRows>
  </ExpandableSection>
{/if}
