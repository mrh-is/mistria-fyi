// oxlint-disable-next-line import/no-namespace -- each store method wraps the engine edit of the same name
import * as edits from "#lib/engine/progress-edits.js";
import type { CollectionItem } from "#lib/engine/progress-edits.js";
import type { ProgressListField } from "#lib/engine/progress-fields.js";
import { factKey } from "#lib/engine/provenance.js";
import { findRecipesForQuest } from "#lib/engine/quest-rewards.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { HandEdit, HandEditActions, HandEditShell, ManualEdit } from "./contract.js";
import type { EditTracker } from "./tracker.js";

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

const createAnimalActions = (shell: Stateful<HandEditShell>, manual: ManualEdit) =>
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

const createCollectionActions = (shell: Stateful<HandEditShell>, manual: ManualEdit) => {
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

const createQuestActions = (
  shell: Stateful<HandEditShell>,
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

export { createAnimalActions, createCollectionActions, createLevelActions, createQuestActions };
