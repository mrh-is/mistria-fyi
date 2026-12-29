import { UPGRADE_IDS } from "#lib/types/acquisition.js";

import type { VariantValidationContext } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { requireNumber } from "./fields.js";

const validateSourceArtifactReplicator = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["originalItemId", "item"]);
};

const validateSourceChickenStatue = (
  source: Readonly<Record<string, unknown>>,
  target: VariantValidationContext,
): void => {
  const { diagnostics, fieldPath, targetId } = target;
  if ("cost" in source && "unlockCondition" in source) {
    malformed("Chicken Statue sources must have either a cost or an unlock condition, not both", {
      ...target,
      source,
    });
  } else if ("cost" in source) {
    requireNumber(source, "cost", { ...target, source });
  } else if (source.unlockCondition !== "breed_all_chicken_tiers") {
    malformed('Expected unlockCondition "breed_all_chicken_tiers"', {
      diagnostics,
      fieldPath: `${fieldPath}.unlockCondition`,
      source,
      targetId,
    });
  }
};

const validateSourceEquipment = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["itemId", "item"]);
};

const validateSourceRecipe = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["recipeId", "recipe"]);
};

const validateSourceScrollBundle = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["bundleItemId", "item"], ["storeId", "store"]);
};

const validateSourceStation = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["stationId", "station"]);
};

const validateSourceStore = (
  _source: Readonly<Record<string, unknown>>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["storeId", "store"]);
};

const validateSourceUpgrade = (
  source: Readonly<Record<string, unknown>>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["storeId", "store"]);
  if (!(UPGRADE_IDS as readonly unknown[]).includes(source.upgradeId)) {
    malformed("Expected an upgrade id", {
      diagnostics,
      fieldPath: `${fieldPath}.upgradeId`,
      source,
      targetId,
    });
  }
};

const validateSourceHorseStatue = (
  source: Readonly<Record<string, unknown>>,
  target: VariantValidationContext,
): void => {
  const { requiredNumbers, stringReferences } = target;
  requiredNumbers.push("cost");
  // The Mistmare names the quest that repairs the statue; its perks name the Mistmare instead.
  if ("questId" in source && "mountAppearanceId" in source) {
    malformed("Horse Statue sources must name either a quest or a mount appearance, not both", {
      ...target,
      source,
    });
  } else if ("mountAppearanceId" in source) {
    stringReferences.push(["mountAppearanceId", "mountAppearance"]);
  } else {
    stringReferences.push(["questId", "quest"]);
  }
};

export {
  validateSourceArtifactReplicator,
  validateSourceChickenStatue,
  validateSourceEquipment,
  validateSourceHorseStatue,
  validateSourceRecipe,
  validateSourceScrollBundle,
  validateSourceStation,
  validateSourceStore,
  validateSourceUpgrade,
};
