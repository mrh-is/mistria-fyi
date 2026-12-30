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

/** Hears a meter's old & new values once an edit that changed it lands. */
type MeterApplied = (before: number, after: number) => void;

interface StarterItemsNotice {
  readonly count: number;
  readonly dismiss: () => void;
  readonly undo: () => void;
}

interface HandEdits {
  readonly actions: {
    readonly completeQuestWithRecipes: (id: QuestId) => QuestCompletion | undefined;
    readonly markDefaultUnlocksComplete: () => void;
    readonly recordInferred: (mutations: () => void) => void;
    readonly setBreakUpsDisabled: (value: boolean) => void;
    readonly setChildChoice: (choice: ChildChoice) => void;
    readonly setHasUpperFloor: (value: boolean) => void;
    readonly setHeartLevel: (id: VillagerId, level: number, onApplied?: MeterApplied) => void;
    readonly setMineFloor: (floor: number, onApplied?: MeterApplied) => void;
    readonly setQuestState: (id: QuestId, state: QuestState) => void;
    readonly setReachedSeason: (season: Season) => void;
    readonly setRenown: (level: number, onApplied?: MeterApplied) => void;
    readonly setSkillLevel: (id: SkillId, level: number, onApplied?: MeterApplied) => void;
    readonly setVillagerRelationship: (id: VillagerId, relationship: VillagerRelationship) => void;
    readonly starterItems: Readonly<StarterItemsNotice> | undefined;
    readonly toggleAlmanacItem: (id: ItemId) => void;
    readonly toggleAlmanacRecipe: (id: RecipeId) => void;
    readonly toggleAnimalCosmetic: (animalId: AnimalId, cosmeticId: CosmeticId) => void;
    readonly toggleAnimalVariant: (animalId: AnimalId, variantId: AnimalVariantId) => void;
    readonly toggleCosmetic: (id: CosmeticId) => void;
    readonly toggleMountAppearance: (id: MountAppearanceId) => void;
    readonly toggleMuseumItem: (id: ItemId) => void;
    readonly togglePerk: (id: PerkId) => void;
    readonly togglePetCosmetic: (id: PetCosmeticSetId) => void;
    readonly togglePetSkin: (id: PetSkinId) => void;
    readonly toggleSpell: (id: SpellId) => void;
    readonly undoQuestWithRecipes: (id: QuestId, completion: QuestCompletion) => void;
  };
  readonly canStartTrackingByHand: boolean;
  readonly chooseSync: () => void;
  readonly clearStarterItems: () => void;
  readonly laneChoiceNeeded: boolean;
  readonly takePendingHandEdit: () => (() => void) | undefined;
}

type HandEditShell = Pick<ProgressShell, "facts" | "history" | "local" | "persistence" | "state">;

type HandEditActions = HandEdits["actions"];

/** Edits one fact as the player's own, once a tracking lane is chosen. */
type ManualEdit = (key: string, edit: (progress: ProgressState) => ProgressState) => void;

/** A manual edit to one level, which reports the change once it applies. */
type MeterEdit = (
  meter: Readonly<{ key: string; read: (progress: ProgressState) => number }>,
  edit: (progress: ProgressState) => ProgressState,
  onApplied: MeterApplied | undefined,
) => void;

interface HandEditOptions<Value> {
  /** Whether the first edit also checks off what every farm starts with. */
  readonly addDefaults?: boolean;
  /** Runs once the edit lands, which can be after the player chooses a lane. */
  readonly onApplied?: (result: Value) => void;
  readonly primary?: string;
}

type HandEdit = <Value>(run: () => Value, options?: HandEditOptions<Value>) => undefined | Value;

export type {
  HandEdit,
  HandEditActions,
  HandEdits,
  HandEditShell,
  ManualEdit,
  MeterEdit,
  StarterItemsNotice,
};
