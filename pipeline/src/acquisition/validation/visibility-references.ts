import type { AcquisitionReferenceKind } from "../reference-index.js";
import type { ConditionValidationContext } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { reference, requireString } from "./fields.js";

const visibilityReference = (
  value: Readonly<Record<string, unknown>>,
  { field, kind }: Readonly<{ field: string; kind: AcquisitionReferenceKind }>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  const { fieldPath } = target;
  if (requireString(value, field, target)) {
    reference(kind, value[field], { ...target, fieldPath: `${fieldPath}.${field}` });
  }
};

const validateVisibilityBiomeReached = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "biomeId", kind: "biome" }, target);
};

const validateVisibilityHeartQuestLevel = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "questId", kind: "quest" }, target);
  visibilityReference(value, { field: "villagerId", kind: "villager" }, target);
};

const validateVisibilityMountVisible = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "mountAppearanceId", kind: "mountAppearance" }, target);
};

const validateVisibilityQuestCategory = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "questType", kind: "questType" }, target);
};

const validateVisibilityRecipeVisible = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "recipeId", kind: "recipe" }, target);
};

const validateVisibilityStoreUnlock = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "storeId", kind: "store" }, target);
  if (value.state !== "available" && value.state !== "completed") {
    malformed("Expected a store unlock state", {
      ...target,
      fieldPath: `${target.fieldPath}.state`,
    });
  }
};

export {
  validateVisibilityBiomeReached,
  validateVisibilityHeartQuestLevel,
  validateVisibilityMountVisible,
  validateVisibilityQuestCategory,
  validateVisibilityRecipeVisible,
  validateVisibilityStoreUnlock,
  visibilityReference,
};
