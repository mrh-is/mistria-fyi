import type { QuestCompletion } from "#lib/engine/progress-edits.js";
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
} from "#lib/types/tracker-data.js";
import type { ChildChoice, ProgressState, QuestState } from "#lib/types/user-progress.js";

import type { ProgressShell } from "../progress-shell.svelte.js";

interface StarterItemsNotice {
  count: number;
  dismiss: () => void;
  undo: () => void;
}

interface HandEdits {
  actions: {
    completeQuestWithRecipes: (id: QuestId) => QuestCompletion | undefined;
    markDefaultUnlocksComplete: () => void;
    recordInferred: (mutations: () => void) => void;
    setBreakUpsDisabled: (value: boolean) => void;
    setChildChoice: (choice: ChildChoice) => void;
    setHasUpperFloor: (value: boolean) => void;
    setHeartLevel: (id: VillagerId, level: number) => void;
    setMineFloor: (floor: number) => void;
    setQuestState: (id: QuestId, state: QuestState) => void;
    setReachedSeason: (season: Season) => void;
    setRenown: (level: number) => void;
    setSkillLevel: (id: SkillId, level: number) => void;
    setVillagerRelationship: (id: VillagerId, relationship: VillagerRelationship) => void;
    readonly starterItems: Readonly<StarterItemsNotice> | undefined;
    toggleAlmanacItem: (id: ItemId) => void;
    toggleAlmanacRecipe: (id: RecipeId) => void;
    toggleAnimalCosmetic: (animalId: AnimalId, cosmeticId: CosmeticId) => void;
    toggleAnimalVariant: (animalId: AnimalId, variantId: AnimalVariantId) => void;
    toggleCosmetic: (id: CosmeticId) => void;
    toggleMountAppearance: (id: MountAppearanceId) => void;
    toggleMuseumItem: (id: ItemId) => void;
    togglePerk: (id: PerkId) => void;
    togglePetCosmetic: (id: PetCosmeticSetId) => void;
    togglePetSkin: (id: PetSkinId) => void;
    toggleSpell: (id: SpellId) => void;
    undoQuestWithRecipes: (id: QuestId, completion: QuestCompletion) => void;
  };
  readonly canStartTrackingByHand: boolean;
  chooseSync: () => void;
  clearStarterItems: () => void;
  readonly laneChoiceNeeded: boolean;
  takePendingHandEdit: () => (() => void) | undefined;
}

type HandEditShell = Pick<ProgressShell, "facts" | "history" | "local" | "persistence" | "state">;

type HandEditActions = HandEdits["actions"];

/** Edits one fact as the player's own, once a tracking lane is chosen. */
type ManualEdit = (key: string, edit: (progress: ProgressState) => ProgressState) => void;

interface HandEditOptions {
  /** Whether the first edit also checks off what every farm starts with. */
  addDefaults?: boolean;
  primary?: string;
}

type HandEdit = <Value>(run: () => Value, options?: HandEditOptions) => undefined | Value;

export type { HandEdit, HandEditActions, HandEdits, HandEditShell, ManualEdit, StarterItemsNotice };
