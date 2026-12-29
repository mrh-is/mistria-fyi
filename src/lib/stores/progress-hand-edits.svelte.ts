// oxlint-disable-next-line import/no-namespace -- each store method wraps the engine edit of the same name
import * as edits from "#lib/engine/progress-edits.js";
import type { CollectionItem, QuestCompletion } from "#lib/engine/progress-edits.js";
import type { ProgressListField } from "#lib/engine/progress-fields.js";
import { editPlaytime, factKey } from "#lib/engine/provenance.js";
import type { FactProvenance } from "#lib/engine/provenance.js";
import { findRecipesForQuest } from "#lib/engine/quest-rewards.js";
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

import type { ProgressShell } from "./progress-shell.svelte.js";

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

/** Records what an edit changed, clearing the resolution of any fact set by hand. */
const recordProvenance = (
  history: ProgressShell["history"],
  changes: ReturnType<typeof edits.editProvenance>,
): void => {
  for (const [key, provenance] of changes) {
    history.provenance[key] = provenance;
    if (provenance.source === "manual" && Object.hasOwn(history.resolutions, key)) {
      const { [key]: _cleared, ...kept } = history.resolutions;
      history.resolutions = kept;
    }
  }
};

interface EditTracker {
  commit: (next: ProgressState) => void;
  /** Runs an edit & records its provenance. Nested edits share the outermost one's diff. */
  track: <Value>(run: () => Value, primary?: string) => Value;
  readonly tracking: boolean;
}

const createEditTracker = (shell: HandEditShell): EditTracker => {
  let tracking = false;

  const runTracked = <Value>(run: () => Value): Value => {
    tracking = true;
    try {
      return run();
    } finally {
      tracking = false;
    }
  };

  return {
    commit(next) {
      // Pending writes use this object's identity to recognize edits to their current base.
      Object.assign(shell.state.progress, next);
    },
    track(run, primary) {
      if (tracking) {
        return run();
      }
      const before = shell.facts;
      const playtime = editPlaytime(shell.history);
      const result = runTracked(run);
      const { facts, history } = shell;
      recordProvenance(
        history,
        edits.editProvenance(history, { after: facts, before }, { playtime, primary }),
      );
      return result;
    },
    get tracking() {
      return tracking;
    },
  };
};

interface StarterItems {
  apply: () => void;
  clear: () => void;
  readonly notice: StarterItemsNotice | undefined;
}

/** Takes back a batch of starter items, except any the player has edited since. */
const removeUnchanged = (
  shell: HandEditShell,
  { commit, track }: EditTracker,
  batch: readonly { key: string; provenance: FactProvenance | undefined }[],
): void => {
  const unchanged = batch.filter(
    ({ key, provenance }) => shell.history.provenance[key] === provenance,
  );
  track(() => {
    commit(
      edits.removeStarterItems(
        shell.state.progress,
        unchanged.map(({ key }) => key),
      ),
    );
  });
};

const createStarterItems = (shell: HandEditShell, tracker: EditTracker): StarterItems => {
  let current = $state.raw<StarterItemsNotice>();

  return {
    apply() {
      const keys = tracker.track(() => {
        const added = edits.addStarterItems(shell.state.progress);
        tracker.commit(added.progress);
        return added.keys;
      });
      if (keys.length === 0) {
        return;
      }
      const batch = keys.map((key) => ({ key, provenance: shell.history.provenance[key] }));
      const notice: StarterItemsNotice = {
        count: keys.length,
        dismiss() {
          if (current === notice) {
            current = undefined;
          }
        },
        undo() {
          if (current === notice) {
            removeUnchanged(shell, tracker, batch);
            notice.dismiss();
          }
        },
      };
      current = notice;
    },
    clear() {
      current = undefined;
    },
    get notice() {
      return current;
    },
  };
};

const createLevelActions = (manual: ManualEdit) =>
  ({
    setBreakUpsDisabled(value) {
      manual("breakUpsDisabled", (progress) => edits.setBreakUpsDisabled(progress, value));
    },
    setChildChoice(choice) {
      manual("childChoice", (progress) => edits.setSimpleProgress(progress, "childChoice", choice));
    },
    setHasUpperFloor(value) {
      manual("hasUpperFloor", (progress) =>
        edits.setSimpleProgress(progress, "hasUpperFloor", value),
      );
    },
    setHeartLevel(id, level) {
      manual(factKey("heartLevels", id), (progress) => edits.setHeartLevel(progress, id, level));
    },
    setMineFloor(floor) {
      manual("mineFloor", (progress) => edits.setMineFloor(progress, floor));
    },
    setQuestState(id, state) {
      manual(factKey("questStates", id), (progress) => edits.setQuestState(progress, id, state));
    },
    setReachedSeason(season) {
      manual("reachedSeason", (progress) => edits.setReachedSeason(progress, season));
    },
    setRenown(level) {
      manual("renown", (progress) => edits.setRenown(progress, level));
    },
    setSkillLevel(id, level) {
      manual(factKey("skillLevels", id), (progress) => edits.setSkillLevel(progress, id, level));
    },
    setVillagerRelationship(id, relationship) {
      manual(factKey("villagerRelationships", id), (progress) =>
        edits.setVillagerRelationship(progress, id, relationship),
      );
    },
  }) satisfies Partial<HandEditActions>;

const createAnimalActions = (shell: HandEditShell, manual: ManualEdit) =>
  ({
    toggleAnimalCosmetic(animalId, cosmeticId) {
      const wanted = shell.state.progress.animalCosmetics[animalId]?.has(cosmeticId) !== true;
      manual(factKey("animalCosmetics", animalId, cosmeticId), (progress) =>
        edits.setAnimalCosmetic(progress, animalId, { cosmetic: cosmeticId, included: wanted }),
      );
    },
    toggleAnimalVariant(animalId, variantId) {
      const wanted = shell.state.progress.animals[animalId]?.has(variantId) !== true;
      manual(factKey("animals", animalId, variantId), (progress) =>
        edits.setAnimalVariant(progress, animalId, { included: wanted, variant: variantId }),
      );
    },
  }) satisfies Partial<HandEditActions>;

const createCollectionActions = (shell: HandEditShell, manual: ManualEdit) => {
  /** The toggle for one collection. */
  const toggle =
    <Field extends ProgressListField>(field: Field) =>
    (id: CollectionItem<Field>): void => {
      const items: ReadonlySet<string> = shell.state.progress[field];
      const wanted = !items.has(id);
      manual(factKey(field, id), (progress) =>
        edits.setCollectionMember(progress, field, { id, included: wanted }),
      );
    };
  return {
    toggleAlmanacItem: toggle("almanac"),
    toggleAlmanacRecipe: toggle("almanacRecipes"),
    toggleCosmetic: toggle("cosmetics"),
    toggleMountAppearance: toggle("mountAppearances"),
    toggleMuseumItem: toggle("museum"),
    togglePerk: toggle("unlockedPerks"),
    togglePetCosmetic: toggle("petCosmetics"),
    togglePetSkin: toggle("petSkins"),
    toggleSpell: toggle("spells"),
  } satisfies Partial<HandEditActions>;
};

interface HandEditOptions {
  /** Whether the first edit also checks off what every farm starts with. */
  addDefaults?: boolean;
  primary?: string;
}
type HandEdit = <Value>(run: () => Value, options?: HandEditOptions) => undefined | Value;

const createQuestActions = (
  shell: HandEditShell,
  commit: EditTracker["commit"],
  handEdit: HandEdit,
) =>
  ({
    /** Cycles the quest & its rewards, or returns undefined while waiting for a lane. */
    completeQuestWithRecipes: (id) =>
      handEdit(
        () => {
          const { progress } = shell.state;
          const recipes = progress.questStates[id] === "obtained" ? findRecipesForQuest(id) : [];
          const next = edits.completeQuestWithRecipes(progress, id, recipes);
          commit(next.progress);
          return next.completion;
        },
        { primary: factKey("questStates", id) },
      ),
    undoQuestWithRecipes(id, completion) {
      handEdit(
        () => {
          commit(edits.undoQuestWithRecipes(shell.state.progress, id, completion));
        },
        { addDefaults: false, primary: factKey("questStates", id) },
      );
    },
  }) satisfies Partial<HandEditActions>;

interface HandEditGate extends Omit<HandEdits, "actions" | "clearStarterItems"> {
  handEdit: HandEdit;
}

/** Whether nothing has been tracked or imported, & no sync lane chosen. */
const isUntouched = (shell: HandEditShell): boolean =>
  !shell.local.syncLane &&
  !shell.state.lastImport &&
  shell.facts.size === 0 &&
  Object.keys(shell.history.provenance).length === 0;

/** Whether an edit must wait for the player to choose how to track. */
const awaitsLane = ({ local, persistence }: HandEditShell): boolean =>
  persistence.ready && !local.syncLane && local.trackingLane === undefined;

/** Holds the first edit until a tracking lane is chosen. Nested edits share one provenance diff. */
const createHandEditGate = (
  shell: HandEditShell,
  tracker: EditTracker,
  starterItems: StarterItems,
): HandEditGate => {
  let pendingHandEdit = $state.raw<(() => void) | undefined>();
  let choosingSync = $state(false);

  const canStartTrackingByHand = $derived(isUntouched(shell));

  const apply: HandEdit = (run, { addDefaults = true, primary } = {}) => {
    const starting = addDefaults && !tracker.tracking && canStartTrackingByHand;
    const result = tracker.track(run, primary);
    if (starting && shell.facts.size > 0) {
      starterItems.apply();
    }
    return result;
  };

  return {
    get canStartTrackingByHand() {
      return canStartTrackingByHand;
    },
    chooseSync() {
      choosingSync = true;
    },
    handEdit(run, options) {
      if (!tracker.tracking && awaitsLane(shell)) {
        choosingSync = false;
        pendingHandEdit = () => {
          apply(run, options);
        };
        return;
      }
      return apply(run, options);
    },
    get laneChoiceNeeded() {
      return pendingHandEdit !== undefined && !choosingSync;
    },
    takePendingHandEdit() {
      const pending = pendingHandEdit;
      pendingHandEdit = undefined;
      choosingSync = false;
      return pending;
    },
  };
};

export const createHandEdits = (shell: HandEditShell): HandEdits => {
  const tracker = createEditTracker(shell);
  const starterItems = createStarterItems(shell, tracker);
  const gate = createHandEditGate(shell, tracker, starterItems);
  const manual: ManualEdit = (key, edit) => {
    gate.handEdit(
      () => {
        tracker.commit(edit(shell.state.progress));
      },
      { primary: key },
    );
  };

  return {
    actions: {
      ...createAnimalActions(shell, manual),
      ...createCollectionActions(shell, manual),
      ...createLevelActions(manual),
      ...createQuestActions(shell, tracker.commit, gate.handEdit),
      markDefaultUnlocksComplete() {
        if (gate.canStartTrackingByHand) {
          starterItems.apply();
        }
      },
      /** Record the net change of a prerequisite batch as inferred. */
      recordInferred(mutations: () => void) {
        gate.handEdit(mutations);
      },
      get starterItems(): Readonly<StarterItemsNotice> | undefined {
        return starterItems.notice;
      },
    },
    get canStartTrackingByHand() {
      return gate.canStartTrackingByHand;
    },
    chooseSync: gate.chooseSync,
    clearStarterItems: starterItems.clear,
    get laneChoiceNeeded() {
      return gate.laneChoiceNeeded;
    },
    takePendingHandEdit: gate.takePendingHandEdit,
  };
};
