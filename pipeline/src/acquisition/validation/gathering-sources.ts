import { UPGRADE_IDS } from "#lib/types/acquisition.js";

import type { AcquisitionReferenceKind } from "../reference-index.js";
import type { ReferenceTarget } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import {
  optionalReference,
  optionalReferenceArray,
  requireNumber,
  requiredReferenceArray,
} from "./fields.js";

interface VariantValidationContext extends ReferenceTarget {
  requiredNumbers: string[];
  requiredStrings: string[];
  stringReferences: [string, AcquisitionReferenceKind][];
}

const validateSourceAnimalProduct = (
  source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  if (source.animalId !== undefined) {
    stringReferences.push(["animalId", "animal"]);
  }
};

const validateSourceArtifactDig = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  optionalReferenceArray(source, { field: "locationIds", kind: "location" }, target);
};

const validateSourceArtifactReplicator = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["originalItemId", "item"]);
};

const validateSourceBaitFish = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  requiredReferenceArray(source, { field: "baitItemIds", kind: "item" }, target);
};

const validateSourceChickenStatue = (
  source: Record<string, unknown>,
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

const validateSourceCrop = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["seedItemId", "item"]);
};

const validateSourceDive = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  optionalReferenceArray(source, { field: "waterTypes", kind: "waterType" }, target);
};

const validateSourceEquipment = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["itemId", "item"]);
};

const validateSourceMine = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["biomeId", "biome"]);
};

const validateSourceMineFloor = (
  _source: Record<string, unknown>,
  { requiredNumbers }: VariantValidationContext,
): void => {
  requiredNumbers.push("floor");
};

const validateSourceMineFish = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  optionalReference(source, { field: "biomeId", kind: "biome" }, target);
};

const validateSourceMinesChest = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  const { stringReferences } = target;
  stringReferences.push(["biomeId", "biome"]);
  optionalReference(source, { field: "lootGroup", kind: "dungeonLootGroup" }, target);
  optionalReference(source, { field: "perkId", kind: "perk" }, target);
};

const validateSourceMinesDigSite = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["biomeId", "biome"], ["perkId", "perk"]);
};

const validateSourceMonster = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["monsterId", "monster"]);
};

const validateSourceRecipe = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["recipeId", "recipe"]);
};

const validateSourceStation = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["stationId", "station"]);
};

const validateSourceSecretChest = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["locationId", "location"]);
};

const validateSourceStore = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["storeId", "store"]);
};

const validateSourceTreasureChest = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["tier", "treasureChestTier"]);
};

const validateSourceTree = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["saplingItemId", "item"]);
};

const validateSourceUpgrade = (
  source: Record<string, unknown>,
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
  source: Record<string, unknown>,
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
  validateSourceAnimalProduct,
  validateSourceArtifactDig,
  validateSourceArtifactReplicator,
  validateSourceBaitFish,
  validateSourceChickenStatue,
  validateSourceCrop,
  validateSourceDive,
  validateSourceEquipment,
  validateSourceHorseStatue,
  validateSourceMine,
  validateSourceMineFish,
  validateSourceMineFloor,
  validateSourceMinesChest,
  validateSourceMinesDigSite,
  validateSourceMonster,
  validateSourceRecipe,
  validateSourceSecretChest,
  validateSourceStation,
  validateSourceStore,
  validateSourceTreasureChest,
  validateSourceTree,
  validateSourceUpgrade,
};
export type { VariantValidationContext };
