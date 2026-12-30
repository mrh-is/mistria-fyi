import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { hasKey } from "#lib/utils/record.js";

import type { AcquisitionReferenceIndex } from "../reference-index.js";
import { isValidConditionObject, validateConditionFields } from "./conditions.js";
import type {
  AcquisitionSourceDiagnostic,
  ConditionValidationContext,
  ValidationScope,
} from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import { SEASON_VALUES, requireNumber, requireRecord, requireString } from "./fields.js";
import { getDenseJsonArrayValues, sortedEntries } from "./json-values.js";
import {
  validateVisibilityBiomeReached,
  validateVisibilityHeartQuestLevel,
  validateVisibilityMountVisible,
  validateVisibilityQuestCategory,
  validateVisibilityRecipeVisible,
  validateVisibilityStoreUnlock,
  visibilityReference,
} from "./visibility-references.js";

interface EntityVisibilityTarget extends ValidationScope {
  readonly entityPath: string;
  readonly targetId: string;
}

const VISIBILITY_FIELDS = {
  always: [],
  and: ["conditions"],
  biomeReached: ["biomeId"],
  hasUpperFloor: [],
  heartLevel: ["level", "villagerId"],
  heartQuestLevel: ["questId", "villagerId"],
  isDating: [],
  married: ["villagerId"],
  mineFloor: ["floor"],
  mountVisible: ["mountAppearanceId"],
  or: ["conditions"],
  perkTierReached: ["perkId"],
  perkUnlocked: ["perkId"],
  previousTownRank: ["questId"],
  questAvailable: ["questId"],
  questCategoryVisible: ["questType"],
  questCompleted: ["questId"],
  reachedSeason: ["season"],
  recipeVisible: ["recipeId"],
  renownLevel: ["level"],
  skillLevel: ["level", "skillId"],
  station: ["stationId"],
  storeUnlock: ["state", "storeId"],
  villagerKnown: ["villagerId"],
} as const satisfies Record<VisibilityCondition["type"], readonly string[]>;

const validateCategoryVisibility = (
  categoryVisibility: unknown,
  references: Readonly<AcquisitionReferenceIndex>,
  diagnostics: Mutable<AcquisitionSourceDiagnostic[]>,
): void => {
  const record = requireRecord(categoryVisibility, {
    diagnostics,
    fieldPath: "categoryVisibility",
    targetId: "categoryVisibility",
  });
  if (!record) {
    return;
  }
  for (const [category, visibility] of sortedEntries(record)) {
    validateVisibility(visibility, {
      active: new Set(),
      diagnostics,
      fieldPath: `categoryVisibility.${category}`,
      references,
      source: undefined,
      targetId: category,
    });
  }
};

const validateEntityVisibility = (
  entity: Readonly<Record<string, unknown>>,
  target: EntityVisibilityTarget,
): void => {
  const { entityPath } = target;
  if (!("visibility" in entity)) {
    return;
  }
  validateVisibility(entity.visibility, {
    ...target,
    active: new Set(),
    fieldPath: `${entityPath}.visibility`,
    source: undefined,
  });
};

const validateVisibilityAnd = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  const { fieldPath } = target;
  const conditions = getDenseJsonArrayValues(value.conditions);
  if (!conditions || conditions.length === 0) {
    malformed("Expected a non-empty array of visibility conditions", {
      ...target,
      fieldPath: `${fieldPath}.conditions`,
    });
    return;
  }
  for (const [index, condition] of conditions.entries()) {
    validateVisibility(condition, { ...target, fieldPath: `${fieldPath}.conditions[${index}]` });
  }
};

const validateVisibilityHeartLevel = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "level", target);
  visibilityReference(value, { field: "villagerId", kind: "villager" }, target);
};

const validateVisibilityMarried = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "villagerId", kind: "villager" }, target);
};

const validateVisibilityMineFloor = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "floor", target);
};

const validateVisibilityPerkUnlocked = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "perkId", kind: "perk" }, target);
};

const validateVisibilityQuestAvailable = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "questId", kind: "quest" }, target);
};

const validateVisibilityStation = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "stationId", kind: "station" }, target);
};

const validateVisibilityReachedSeason = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  const { fieldPath } = target;
  if (requireString(value, "season", target) && !SEASON_VALUES.has(value.season)) {
    malformed(`Unknown season "${value.season}"`, { ...target, fieldPath: `${fieldPath}.season` });
  }
};

const validateVisibilityRenownLevel = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "level", target);
};

const validateVisibilitySkillLevel = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "level", target);
  visibilityReference(value, { field: "skillId", kind: "skill" }, target);
};

type VisibilityValidator = (
  value: Readonly<Record<string, unknown>>,
  context: ConditionValidationContext<object | undefined>,
) => void;

/** For the types that hold no data, so there's nothing to check. */
const noVisibilityFields: VisibilityValidator = () => {};

/** Every visibility type needs an entry, so a new one can't skip validation unnoticed. */
const VISIBILITY_VALIDATORS: Record<keyof typeof VISIBILITY_FIELDS, VisibilityValidator> = {
  always: noVisibilityFields,
  and: validateVisibilityAnd,
  biomeReached: validateVisibilityBiomeReached,
  hasUpperFloor: noVisibilityFields,
  heartLevel: validateVisibilityHeartLevel,
  heartQuestLevel: validateVisibilityHeartQuestLevel,
  isDating: noVisibilityFields,
  married: validateVisibilityMarried,
  mineFloor: validateVisibilityMineFloor,
  mountVisible: validateVisibilityMountVisible,
  or: validateVisibilityAnd,
  perkTierReached: validateVisibilityPerkUnlocked,
  perkUnlocked: validateVisibilityPerkUnlocked,
  previousTownRank: validateVisibilityQuestAvailable,
  questAvailable: validateVisibilityQuestAvailable,
  questCategoryVisible: validateVisibilityQuestCategory,
  questCompleted: validateVisibilityQuestAvailable,
  reachedSeason: validateVisibilityReachedSeason,
  recipeVisible: validateVisibilityRecipeVisible,
  renownLevel: validateVisibilityRenownLevel,
  skillLevel: validateVisibilitySkillLevel,
  station: validateVisibilityStation,
  storeUnlock: validateVisibilityStoreUnlock,
  villagerKnown: validateVisibilityMarried,
};

const runVisibilityValidator = (
  type: keyof typeof VISIBILITY_FIELDS,
  value: Readonly<Record<string, unknown>>,
  context: ConditionValidationContext<object | undefined>,
): void => {
  context.active.add(value);
  try {
    VISIBILITY_VALIDATORS[type](value, context);
  } finally {
    context.active.delete(value);
  }
};

const validateVisibility = (
  value: unknown,
  target: ConditionValidationContext<object | undefined>,
): void => {
  const { fieldPath } = target;
  if (!isValidConditionObject(value, "visibility", target)) {
    return;
  }
  const { type } = value;
  if (typeof type !== "string" || !hasKey(VISIBILITY_FIELDS, type)) {
    malformed("Expected a known visibility type", { ...target, fieldPath: `${fieldPath}.type` });
    return;
  }
  validateConditionFields(
    value,
    { allowedFields: VISIBILITY_FIELDS[type], label: "visibility", type },
    target,
  );
  runVisibilityValidator(type, value, target);
};

/** Validates the `visibility` of entities that carry no acquisition sources. */
const validateVisibilityOnly = (
  collectionPath: string,
  entities: unknown,
  { references, diagnostics }: ValidationScope,
): void => {
  const record = requireRecord(entities, {
    diagnostics,
    fieldPath: collectionPath,
    targetId: collectionPath,
  });
  if (!record) {
    return;
  }
  for (const [entityId, entity] of sortedEntries(record)) {
    const entityPath = `${collectionPath}.${entityId}`;
    const entityRecord = requireRecord(entity, {
      diagnostics,
      fieldPath: entityPath,
      targetId: entityId,
    });
    if (entityRecord) {
      validateEntityVisibility(entityRecord, {
        diagnostics,
        entityPath,
        references,
        targetId: entityId,
      });
    }
  }
};

export {
  validateCategoryVisibility,
  validateEntityVisibility,
  validateVisibility,
  validateVisibilityOnly,
};
