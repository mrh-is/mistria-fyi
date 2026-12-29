import type { SourcedCategoryKey } from "#lib/engine/categories.js";
import type { Source } from "#lib/types/acquisition.js";
import type { AlmanacEntry, ItemId, TrackerData } from "#lib/types/tracker-data.js";
import { recordKeys } from "#lib/utils/record.js";

interface TrackerIndex {
  almanacCanonicalIds: ItemId[];
  almanacEntries: AlmanacEntry[];
  almanacEntryByCanonicalId: ReadonlyMap<ItemId, AlmanacEntry>;
  categorySourceTypes: Readonly<Record<"all" | SourcedCategoryKey, readonly SourceType[]>>;
  getAggregatedAlmanacSources: (almanacItemId: ItemId) => Source[];
  memberToCanonicalAlmanacId: ReadonlyMap<ItemId, ItemId>;
  uniqueAlmanacCanonicalIds: ItemId[];
}

type SourceType = Source["type"];

const buildTrackerIndex = (trackerData: TrackerData): TrackerIndex => {
  const almanacEntries = Object.values(trackerData.almanac).flatMap(({ items }) => items);
  const almanacEntryByCanonicalId = new Map<ItemId, AlmanacEntry>();
  const memberToCanonicalAlmanacId = new Map<ItemId, ItemId>();

  for (const entry of almanacEntries) {
    const [canonicalId] = entry.itemIds;
    almanacEntryByCanonicalId.set(canonicalId, entry);
    for (const memberId of entry.itemIds) {
      memberToCanonicalAlmanacId.set(memberId, canonicalId);
    }
  }

  const almanacCanonicalIds = almanacEntries.map((entry) => entry.itemIds[0]);
  const uniqueAlmanacCanonicalIds = [...new Set(almanacCanonicalIds)].toSorted();
  const aggregatedAlmanacSources = new Map<ItemId, Source[]>();

  const getAggregatedAlmanacSources = (almanacItemId: ItemId): Source[] => {
    const resolvedCanonicalId = memberToCanonicalAlmanacId.get(almanacItemId) ?? almanacItemId;
    const cached = aggregatedAlmanacSources.get(resolvedCanonicalId);
    if (cached) {
      return cached;
    }

    const entry = almanacEntryByCanonicalId.get(resolvedCanonicalId);
    if (!entry || entry.itemIds.length <= 1) {
      const singleItemSources = trackerData.items[resolvedCanonicalId].sources;
      aggregatedAlmanacSources.set(resolvedCanonicalId, singleItemSources);
      return singleItemSources;
    }

    const seen = new Set<string>();
    const sources: Source[] = [];
    for (const itemId of entry.itemIds) {
      for (const source of trackerData.items[itemId].sources) {
        const key = JSON.stringify(source);
        if (!seen.has(key)) {
          seen.add(key);
          sources.push(source);
        }
      }
    }

    aggregatedAlmanacSources.set(resolvedCanonicalId, sources);
    return sources;
  };

  const uniqueSourceTypes = (types: Iterable<SourceType>): readonly SourceType[] => [
    ...new Set(types),
  ];

  const categorySourceTypesWithoutAll = {
    almanac: uniqueSourceTypes(
      almanacEntries.flatMap((entry) =>
        entry.itemIds.flatMap((itemId) =>
          trackerData.items[itemId].sources.map(({ type }) => type),
        ),
      ),
    ),
    animals: uniqueSourceTypes([
      ...Object.values(trackerData.animals).flatMap(({ variantTiers }) =>
        variantTiers.flatMap((tier) => Object.values(tier).map(({ source }) => source.type)),
      ),
      ...Object.values(trackerData.animals).flatMap(({ cosmetics }) =>
        Object.values(cosmetics).flatMap(({ sources }) => sources.map(({ type }) => type)),
      ),
      ...Object.values(trackerData.mount.appearances).flatMap(({ sources }) =>
        sources.map(({ type }) => type),
      ),
      ...Object.values(trackerData.mount.perks).flatMap(({ sources }) =>
        sources.map(({ type }) => type),
      ),
      ...Object.values(trackerData.pets.cosmetics).flatMap(({ sources }) =>
        sources.map(({ type }) => type),
      ),
      ...Object.values(trackerData.pets.skins).flatMap(({ sources }) =>
        sources.map(({ type }) => type),
      ),
    ]),
    cosmetics: uniqueSourceTypes(
      Object.values(trackerData.cosmetics).flatMap(({ sources }) =>
        sources.map(({ type }) => type),
      ),
    ),
    mines: uniqueSourceTypes(
      Object.values(trackerData.mines.spells).flatMap(({ sources }) =>
        sources.map(({ type }) => type),
      ),
    ),
    museum: uniqueSourceTypes(
      Object.values(trackerData.museum).flatMap(({ sets }) =>
        Object.values(sets).flatMap(({ items }) =>
          items.flatMap((itemId) => trackerData.items[itemId].sources.map(({ type }) => type)),
        ),
      ),
    ),
    quests: uniqueSourceTypes(
      recordKeys(trackerData.quests).flatMap((questType) => {
        if (questType === "fetch") {
          return Object.values(trackerData.quests.fetch).flatMap(({ itemId }) =>
            trackerData.items[itemId].sources.map(({ type }) => type),
          );
        }
        if (questType === "cooking") {
          return Object.values(trackerData.quests.cooking).flatMap((quest) =>
            "recipeId" in quest
              ? trackerData.recipes[quest.recipeId].sources.map(({ type }) => type)
              : [],
          );
        }
        return [];
      }),
    ),
    recipes: uniqueSourceTypes(
      Object.values(trackerData.recipes).flatMap(({ sources }) => sources.map(({ type }) => type)),
    ),
  } satisfies Readonly<Record<SourcedCategoryKey, readonly SourceType[]>>;

  const categorySourceTypes = {
    ...categorySourceTypesWithoutAll,
    all: uniqueSourceTypes(Object.values(categorySourceTypesWithoutAll).flat()),
  } satisfies Readonly<Record<string, readonly SourceType[]>>;

  return {
    almanacCanonicalIds,
    almanacEntries,
    almanacEntryByCanonicalId,
    categorySourceTypes,
    getAggregatedAlmanacSources,
    memberToCanonicalAlmanacId,
    uniqueAlmanacCanonicalIds,
  };
};

export { buildTrackerIndex };
export type { TrackerIndex };
