import type { TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { hasKey, lookup, recordEntries } from "#lib/utils/record.js";

/** The records that own the facts a reference condition points at. */
type VisibilityReferences = Pick<
  TrackerData,
  | "categoryVisibility"
  | "mines"
  | "mount"
  | "perkTierLevels"
  | "quests"
  | "recipes"
  | "renown"
  | "skills"
  | "stores"
>;

type ReferenceType =
  | "biomeReached"
  | "heartQuestLevel"
  | "mountVisible"
  | "perkTierReached"
  | "previousTownRank"
  | "questCategoryVisible"
  | "recipeVisible"
  | "storeUnlock";

type ReferenceByType = {
  readonly [Type in ReferenceType]: Extract<VisibilityCondition, { type: Type }>;
};

const referenceResolvers: {
  [Type in ReferenceType]: (
    condition: ReferenceByType[Type],
    data: VisibilityReferences,
  ) => undefined | VisibilityCondition;
} = {
  biomeReached: ({ biomeId }, data) => {
    const biome = data.mines.biomes.find(({ id }) => id === biomeId);
    return biome && { floor: biome.floors.start, type: "mineFloor" };
  },
  heartQuestLevel: ({ questId, villagerId }, data) => {
    const quest = lookup(data.quests.heart, questId);
    return quest && { level: quest.heartLevel, type: "heartLevel", villagerId };
  },
  mountVisible: ({ mountAppearanceId }, data) =>
    lookup(data.mount.appearances, mountAppearanceId)?.visibility,
  perkTierReached: ({ perkId }, data) => {
    const [gate] = recordEntries(data.skills).flatMap(([skillId, { perkTiers }]) => {
      const tier = perkTiers.findIndex((perks) => hasKey(perks, perkId));
      return tier === -1
        ? []
        : [{ level: data.perkTierLevels[tier], skillId, type: "skillLevel" as const }];
    });
    return gate;
  },
  previousTownRank: ({ questId }, data) => {
    const target = lookup(data.quests.story, questId)?.townRankLevel;
    const { townRanks } = data.renown;
    const index = townRanks.findIndex(({ levels }) => levels.start === target);
    return index > 0
      ? { level: townRanks[index - 1].levels.start, type: "renownLevel" }
      : undefined;
  },
  questCategoryVisible: ({ questType }, data) => data.categoryVisibility[questType],
  recipeVisible: ({ recipeId }, data) => lookup(data.recipes, recipeId)?.visibility,
  storeUnlock: ({ state, storeId }, data) => {
    const store = lookup(data.stores, storeId);
    if (!store) {
      return;
    }
    if (!store.visibility) {
      return { type: "always" };
    }
    return {
      questId: store.visibility.questId,
      type: state === "available" ? "questAvailable" : "questCompleted",
    };
  },
};

type ReferenceCondition = ReferenceByType[ReferenceType];

const resolveReferenceByType = <Type extends ReferenceType>(
  type: Type,
  condition: ReferenceByType[Type],
  data: VisibilityReferences,
): undefined | VisibilityCondition => referenceResolvers[type](condition, data);

const isReferenceCondition = (condition: VisibilityCondition): condition is ReferenceCondition =>
  hasKey(referenceResolvers, condition.type);

/** Expands a reference into the owning record's condition, or `undefined` if no record matches. */
const resolveReference = (
  condition: ReferenceCondition,
  data: undefined | VisibilityReferences,
): undefined | VisibilityCondition =>
  data && resolveReferenceByType(condition.type, condition, data);

export { isReferenceCondition, resolveReference };
export type { ReferenceCondition, VisibilityReferences };
