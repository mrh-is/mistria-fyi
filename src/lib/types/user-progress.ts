/**
 * The player's recorded progress & the results of merging a save into it. These are domain types
 * shared by the engine, the store, & the UI; the store owns the mutable instance.
 */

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
  Season,
  SkillId,
  SpellId,
  VillagerId,
  VillagerRelationship,
} from "./tracker-data.js";

/** Version stamped on every persisted progress blob; the browser suites build fixtures from it. */
const CURRENT_SERIALIZATION_VERSION = 10;
const CHILD_CHOICES = ["no", "undeclared", "yes"] as const;
const QUEST_STATES = ["completed", "none", "obtained"] as const;
type ChildChoice = (typeof CHILD_CHOICES)[number];
interface ProgressState {
  readonly almanac: ReadonlySet<ItemId>;
  readonly almanacRecipes: ReadonlySet<RecipeId>;
  readonly animalCosmetics: Readonly<Partial<Record<AnimalId, ReadonlySet<CosmeticId>>>>;
  readonly animals: Readonly<Partial<Record<AnimalId, ReadonlySet<AnimalVariantId>>>>;
  readonly breakUpsDisabled: boolean;
  readonly childChoice: ChildChoice;
  readonly cosmetics: ReadonlySet<CosmeticId>;
  readonly hasUpperFloor: boolean;
  readonly heartLevels: Readonly<Partial<Record<VillagerId, number>>>;
  readonly mineFloor: number;
  readonly mountAppearances: ReadonlySet<MountAppearanceId>;
  readonly museum: ReadonlySet<ItemId>;
  readonly petCosmetics: ReadonlySet<PetCosmeticSetId>;
  readonly petSkins: ReadonlySet<PetSkinId>;
  readonly questStates: Readonly<Partial<Record<QuestId, QuestState>>>;
  readonly reachedSeason: Season;
  readonly renown: number;
  readonly skillLevels: Readonly<Partial<Record<SkillId, number>>>;
  /** Player spells, unlocked through mine progression but usable anywhere. */
  readonly spells: ReadonlySet<SpellId>;
  readonly unlockedPerks: ReadonlySet<PerkId>;
  readonly villagerRelationships: Readonly<Partial<Record<VillagerId, VillagerRelationship>>>;
}

/**
 * A household fact (spouse identity or child choice) that a merge could not apply because it
 * conflicts with locally recorded progress. The merge keeps the local value and reports the
 * conflict rather than guessing; see docs on `mergeFromSave` for the policy.
 */
type MergeConflict =
  | {
      readonly incomingChildChoice: Exclude<ChildChoice, "undeclared">;
      readonly kind: "childChoice";
      readonly localChildChoice: Exclude<ChildChoice, "undeclared">;
      readonly villagerId: VillagerId;
    }
  | {
      readonly incomingRelationship: VillagerRelationship;
      readonly kind: "relationship";
      readonly localRelationship: VillagerRelationship;
      readonly villagerId: VillagerId;
    }
  | {
      readonly incomingVillagerId: VillagerId;
      readonly kind: "spouse";
      readonly localVillagerId: VillagerId;
    };

interface MergeCounts {
  readonly almanac: number;
  readonly almanacRecipes: number;
  readonly animalCosmetics: number;
  readonly animals: number;
  readonly breakUpsDisabled: number;
  readonly childChoice: number;
  readonly cosmetics: number;
  readonly hasUpperFloor: number;
  readonly heartLevels: number;
  readonly mineFloor: number;
  readonly mountAppearances: number;
  readonly museum: number;
  readonly perks: number;
  readonly petCosmetics: number;
  readonly petSkins: number;
  readonly quests: number;
  readonly reachedSeason: number;
  readonly renown: number;
  readonly skillLevels: number;
  readonly spells: number;
  readonly villagerRelationships: number;
}

/** What the store’s `mergeFromSave` applied and what it skipped rather than guessing. */
interface MergeResult {
  readonly conflicts: readonly MergeConflict[];
  readonly counts: MergeCounts;
}

type QuestState = (typeof QUEST_STATES)[number];

export { CHILD_CHOICES, CURRENT_SERIALIZATION_VERSION, QUEST_STATES };
export type { ChildChoice, MergeConflict, MergeCounts, MergeResult, ProgressState, QuestState };
