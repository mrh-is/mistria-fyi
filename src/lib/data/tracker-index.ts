import type { SourcedCategoryKey } from "#lib/engine/categories.js";
import type { Source } from "#lib/types/acquisition.js";
import type { AlmanacEntry, ItemId, TrackerData } from "#lib/types/tracker-data.js";
import { recordKeys } from "#lib/utils/record.js";

interface TrackerIndex {
  readonly almanacCanonicalIds: readonly ItemId[];
  readonly almanacEntries: readonly AlmanacEntry[];
  readonly almanacEntryByCanonicalId: ReadonlyMap<ItemId, AlmanacEntry>;
  readonly categorySourceTypes: Readonly<Record<"all" | SourcedCategoryKey, readonly SourceType[]>>;
  readonly getAggregatedAlmanacSources: (almanacItemId: ItemId) => readonly Source[];
  readonly memberToCanonicalAlmanacId: ReadonlyMap<ItemId, ItemId>;
  readonly uniqueAlmanacCanonicalIds: readonly ItemId[];
}

type SourceType = Source["type"];

/** Each distinct source once, in the order it first appears. */
const uniqueSources = (sources: readonly Source[]): Source[] => {
  const seen = new Map<string, Source>();
  for (const source of sources) {
    const key = JSON.stringify(source);
    if (!seen.has(key)) {
      seen.set(key, source);
    }
  }
  return [...seen.values()];
};

const sourceTypes = (entries: readonly { readonly sources: readonly Source[] }[]): SourceType[] =>
  entries.flatMap(({ sources }) => sources.map(({ type }) => type));

const animalSourceTypes = ({ animals, mount, pets }: TrackerData): SourceType[] => [
  ...Object.values(animals).flatMap(({ variantTiers }) =>
    variantTiers.flatMap((tier) => Object.values(tier).map(({ source }) => source.type)),
  ),
  ...Object.values(animals).flatMap(({ cosmetics }) => sourceTypes(Object.values(cosmetics))),
  ...sourceTypes(Object.values(mount.appearances)),
  ...sourceTypes(Object.values(mount.perks)),
  ...sourceTypes(Object.values(pets.cosmetics)),
  ...sourceTypes(Object.values(pets.skins)),
];

/** Quests that ask for an item or a dish, by where that item or its recipe comes from. */
const questSourceTypes = ({ items, quests, recipes }: TrackerData): SourceType[] =>
  recordKeys(quests).flatMap((questType) => {
    if (questType === "fetch") {
      return sourceTypes(Object.values(quests.fetch).map(({ itemId }) => items[itemId]));
    }
    if (questType === "cooking") {
      return Object.values(quests.cooking).flatMap((quest) =>
        "recipeId" in quest ? sourceTypes([recipes[quest.recipeId]]) : [],
      );
    }
    return [];
  });

const indexSourceTypes = (
  trackerData: TrackerData,
  almanacEntries: readonly AlmanacEntry[],
): TrackerIndex["categorySourceTypes"] => {
  const { cosmetics, items, mines, museum, recipes } = trackerData;
  const types: Record<SourcedCategoryKey, SourceType[]> = {
    almanac: sourceTypes(
      almanacEntries.flatMap(({ itemIds }) => itemIds.map((itemId) => items[itemId])),
    ),
    animals: animalSourceTypes(trackerData),
    cosmetics: sourceTypes(Object.values(cosmetics)),
    mines: sourceTypes(Object.values(mines.spells)),
    museum: sourceTypes(
      Object.values(museum)
        .flatMap(({ sets }) => Object.values(sets))
        .flatMap((set) => set.items.map((itemId) => items[itemId])),
    ),
    quests: questSourceTypes(trackerData),
    recipes: sourceTypes(Object.values(recipes)),
  };
  const unique = (values: readonly SourceType[]): SourceType[] => [...new Set(values)];
  return {
    all: unique(Object.values(types).flat()),
    almanac: unique(types.almanac),
    animals: unique(types.animals),
    cosmetics: unique(types.cosmetics),
    mines: unique(types.mines),
    museum: unique(types.museum),
    quests: unique(types.quests),
    recipes: unique(types.recipes),
  };
};

const buildTrackerIndex = (trackerData: TrackerData): TrackerIndex => {
  const almanacEntries = Object.values(trackerData.almanac).flatMap(({ items }) => items);
  const almanacEntryByCanonicalId = new Map(
    almanacEntries.map((entry) => [entry.itemIds[0], entry]),
  );
  const memberToCanonicalAlmanacId = new Map(
    almanacEntries.flatMap(({ itemIds }) => itemIds.map((itemId) => [itemId, itemIds[0]])),
  );
  const almanacCanonicalIds = almanacEntries.map((entry) => entry.itemIds[0]);
  const aggregatedSources = new Map<ItemId, readonly Source[]>();

  return {
    almanacCanonicalIds,
    almanacEntries,
    almanacEntryByCanonicalId,
    categorySourceTypes: indexSourceTypes(trackerData, almanacEntries),
    getAggregatedAlmanacSources: (almanacItemId) => {
      const canonicalId = memberToCanonicalAlmanacId.get(almanacItemId) ?? almanacItemId;
      const cached = aggregatedSources.get(canonicalId);
      if (cached) {
        return cached;
      }
      const itemIds = almanacEntryByCanonicalId.get(canonicalId)?.itemIds ?? [canonicalId];
      const sources =
        itemIds.length > 1
          ? uniqueSources(itemIds.flatMap((itemId) => trackerData.items[itemId].sources))
          : trackerData.items[canonicalId].sources;
      aggregatedSources.set(canonicalId, sources);
      return sources;
    },
    memberToCanonicalAlmanacId,
    uniqueAlmanacCanonicalIds: [...new Set(almanacCanonicalIds)].toSorted(),
  };
};

export { buildTrackerIndex };
export type { TrackerIndex };
