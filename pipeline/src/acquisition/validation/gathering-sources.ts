import type { VariantValidationContext } from "./diagnostics.js";
import { optionalReference, optionalReferenceArray, requiredReferenceArray } from "./fields.js";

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

const validateSourceBaitFish = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  requiredReferenceArray(source, { field: "baitItemIds", kind: "item" }, target);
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

const validateSourceSecretChest = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["locationId", "location"]);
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

export {
  validateSourceAnimalProduct,
  validateSourceArtifactDig,
  validateSourceBaitFish,
  validateSourceCrop,
  validateSourceDive,
  validateSourceMine,
  validateSourceMineFish,
  validateSourceMineFloor,
  validateSourceMinesChest,
  validateSourceMinesDigSite,
  validateSourceMonster,
  validateSourceSecretChest,
  validateSourceTreasureChest,
  validateSourceTree,
};
