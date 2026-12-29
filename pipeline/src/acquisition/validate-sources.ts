import {
  CUTSCENE_SOURCE_IDS,
  DATE_INSPIRATION_DROP_ACTIVITIES,
  UPGRADE_IDS,
} from "#lib/types/acquisition.js";
import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import { SEASONS, WEATHERS } from "#lib/types/tracker-data.js";
import type { QuestType, TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { hasText } from "#lib/utils/has-text.js";
import { hasKey } from "#lib/utils/record.js";

import { compareStrings } from "../ordering.js";
import type { AcquisitionReferenceIndex, AcquisitionReferenceKind } from "./reference-index.js";
import { getSourceProvenance } from "./source-accumulator.js";

/**
 * The assembled tracker data the validator walks. It is the real `TrackerData` contract with no
 * cast; every field is still checked at runtime because extraction and overrides are untyped.
 */
type AcquisitionSourceAssembly = Pick<
  TrackerData,
  | "almanac"
  | "animals"
  | "categoryVisibility"
  | "cosmetics"
  | "items"
  | "mines"
  | "mount"
  | "museum"
  | "pets"
  | "quests"
  | "recipes"
  | "stores"
  | "villagers"
>;

interface AcquisitionSourceDiagnostic {
  fieldPath: string;
  kind: AcquisitionSourceDiagnosticKind;
  message: string;
  sourceFieldPath?: string;
  sourcePath?: string;
  targetId: string;
}

type AcquisitionSourceDiagnosticKind =
  | "excluded-id-reference"
  | "malformed-payload"
  | "missing-source"
  | "recipe-cycle"
  | "unresolved-reference";

interface ValidationScope {
  diagnostics: AcquisitionSourceDiagnostic[];
  references: AcquisitionReferenceIndex;
}

interface DiagnosticTarget {
  diagnostics: AcquisitionSourceDiagnostic[];
  fieldPath: string;
  source?: object | undefined;
  targetId: string;
}

interface ReferenceTarget extends DiagnosticTarget, ValidationScope {}

interface ReferenceField {
  field: string;
  kind: AcquisitionReferenceKind;
}

interface EntityValidationContext extends ValidationScope {
  options?: EntityCollectionOptions;
}

interface EntityVisibilityTarget extends ValidationScope {
  entityPath: string;
  targetId: string;
}

interface QuestValidationTarget extends ValidationScope {
  questId: string;
  questPath: string;
}

interface IdArrayValidationContext extends ReferenceTarget {
  nonEmpty: boolean;
}

/** Options for one collection of entities that carry `sources` and an optional `visibility`. */
interface EntityCollectionOptions {
  /** Emits `missing-source` when an entity has an empty `sources` array. */
  missingSourceLabel?: string;
  /** The registry each entity's own ID must resolve in. */
  selfKind?: AcquisitionReferenceKind;
}

type QuestFieldRule =
  | { field: string; kind: AcquisitionReferenceKind; required: boolean; type: "reference" }
  | { field: string; required: boolean; type: "heartLevelChanges" }
  | { field: string; required: boolean; type: "number" };

const DIAGNOSTIC_ORDER: Record<AcquisitionSourceDiagnosticKind, number> = {
  "excluded-id-reference": 3,
  "malformed-payload": 1,
  "missing-source": 0,
  "recipe-cycle": 4,
  "unresolved-reference": 2,
};

const AVAILABILITY_FIELDS = {
  all: ["conditions"],
  always: [],
  any: ["conditions"],
  dateUnlocked: ["dateId"],
  gamePredicate: ["predicate", "value"],
  hasUpperFloor: [],
  heartLevel: ["level", "villagerId"],
  isDating: [],
  itemAcquired: ["itemId"],
  mineFloor: ["floor"],
  not: ["condition"],
  perkUnlocked: ["perkId"],
  quest: ["questId", "state"],
  reachedSeason: ["season"],
  renownLevel: ["level"],
  season: ["seasons"],
  skillLevel: ["level", "skillId"],
  time: ["end", "start"],
  weather: ["weathers"],
} as const satisfies Record<AvailabilityCondition["type"], readonly string[]>;

const VISIBILITY_FIELDS = {
  always: [],
  and: ["conditions"],
  hasUpperFloor: [],
  heartLevel: ["level", "villagerId"],
  isDating: [],
  married: ["villagerId"],
  mineFloor: ["floor"],
  or: ["conditions"],
  perkUnlocked: ["perkId"],
  questAvailable: ["questId"],
  questCompleted: ["questId"],
  reachedSeason: ["season"],
  renownLevel: ["level"],
  skillLevel: ["level", "skillId"],
  station: ["stationId"],
  villagerKnown: ["villagerId"],
} as const satisfies Record<VisibilityCondition["type"], readonly string[]>;

/** Per-quest-type fields beyond `sources` & `visibility`, mirroring `QuestTypeMap`. */
const QUEST_FIELDS = {
  cooking: [{ field: "recipeId", kind: "recipe", required: true, type: "reference" }],
  crown: [],
  fetch: [
    { field: "itemId", kind: "item", required: true, type: "reference" },
    { field: "rewardRecipeId", kind: "recipe", required: false, type: "reference" },
    { field: "villager", kind: "villager", required: true, type: "reference" },
  ],
  heart: [
    { field: "heartLevel", required: true, type: "number" },
    { field: "villager", kind: "villager", required: true, type: "reference" },
  ],
  mission: [],
  story: [{ field: "heartLevelChanges", required: false, type: "heartLevelChanges" }],
} as const satisfies Record<QuestType, readonly QuestFieldRule[]>;

const SEASON_VALUES = new Set<string>(SEASONS);
const WEATHER_VALUES = new Set<string>(WEATHERS);

const SOURCE_FIELDS = {
  animal_product: ["animalId"],
  artifact_dig: ["locationIds"],
  artifact_replicator: ["originalItemId"],
  bait_fish: ["baitItemIds"],
  breed: [],
  bug_catch: ["locationIds"],
  chicken_statue: [],
  crop: ["greenhouse", "seedItemId"],
  cutscene: ["cutsceneId"],
  date: ["dateId"],
  date_inspiration: ["itemId"],
  date_inspiration_drop: ["activity", "dateId", "locationId"],
  default: [],
  dive: ["waterTypes"],
  donate_item: ["triggerItemId"],
  engagement: [],
  equipment: ["itemId"],
  festival: ["festivalId", "storeId"],
  festival_activity: ["activityId", "festivalId"],
  fish: ["waterTypes"],
  fish_trap: ["baitItemIds"],
  forage: ["locationIds"],
  horse_statue: ["cost", "mountAppearanceId", "questId"],
  letter: ["letterId", "trigger"],
  lost_and_found: [],
  mine: ["biomeId"],
  mine_fish: ["biomeId"],
  mine_floor: ["floor"],
  mines_chest: ["biomeId", "lootGroup", "perkId"],
  mines_dig_site: ["biomeId", "perkId"],
  monster: ["monsterId"],
  monster_feed: ["monsterId"],
  museum_donation: ["setCount", "wingId"],
  perk: ["perkId"],
  perk_drop: ["activity", "perkId"],
  proposal: ["villagerId"],
  quest: ["challengeRecipeId", "choiceId", "questId", "questType", "requestedItemId", "trigger"],
  reach_day: ["triggerDate"],
  recipe: ["recipeId"],
  renown: ["level"],
  ritual_chamber: ["perkId"],
  scroll_bundle: ["bundleItemId", "storeId"],
  secret_chest: ["locationId"],
  ship_item: ["triggerItemId"],
  spouseGift: ["villagerId"],
  station: ["stationId"],
  store: ["storeId"],
  treasure_chest: ["tier"],
  tree: ["saplingItemId"],
  upgrade: ["storeId", "upgradeId"],
  wedding: [],
  wishing_well: ["cost"],
} as const satisfies Record<Source["type"], readonly string[]>;

const SOURCE_DETAIL_FIELDS = ["availability", "cost", "visibility", "weight"];

class AcquisitionSourceValidationError extends Error {
  readonly diagnostics: AcquisitionSourceDiagnostic[];

  constructor(diagnostics: AcquisitionSourceDiagnostic[]) {
    super(
      `Acquisition source validation failed with ${diagnostics.length} diagnostic${diagnostics.length === 1 ? "" : "s"}:\n${diagnostics
        .map(
          (diagnostic) =>
            `[${diagnostic.kind}] ${diagnostic.targetId} at ${diagnostic.fieldPath}: ${diagnostic.message}${
              hasText(diagnostic.sourcePath)
                ? ` (from ${diagnostic.sourceFieldPath} in ${diagnostic.sourcePath})`
                : ""
            }`,
        )
        .join("\n")}`,
    );
    this.diagnostics = diagnostics;
    this.name = "AcquisitionSourceValidationError";
  }
}

const validateItemAndRecipeRegistries = (
  data: Readonly<Record<keyof AcquisitionSourceAssembly, unknown>>,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  validateEntities("cosmetics", data.cosmetics, {
    diagnostics,
    options: {
      missingSourceLabel: "Cosmetic",
      selfKind: "cosmetic",
    },
    references,
  });
  validateEntities("items", data.items, {
    diagnostics,
    options: {
      missingSourceLabel: "Item",
      selfKind: "item",
    },
    references,
  });
  validateEntities("recipes", data.recipes, {
    diagnostics,
    options: {
      missingSourceLabel: "Recipe",
      selfKind: "recipe",
    },
    references,
  });
};

const validateSourcedRegistries = (
  data: Readonly<Record<keyof AcquisitionSourceAssembly, unknown>>,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  validateAnimals(data.animals, references, diagnostics);
  validatePets(data.pets, references, diagnostics);
  validateMount(data.mount, references, diagnostics);
  validateSpells(data.mines, references, diagnostics);
  validateQuests(data.quests, references, diagnostics);
};

const validateVisibilityRegistries = (
  data: Readonly<Record<keyof AcquisitionSourceAssembly, unknown>>,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  validateVisibilityOnly("stores", data.stores, { diagnostics, references });
  validateVisibilityOnly("villagers", data.villagers, { diagnostics, references });
  validateCategoryVisibility(data.categoryVisibility, references, diagnostics);
  validateAlmanac(data.almanac, references, diagnostics);
  validateMuseum(data.museum, references, diagnostics);
};

const validateAcquisitionSources = (
  trackerData: AcquisitionSourceAssembly,
  references: AcquisitionReferenceIndex,
): void => {
  const diagnostics: AcquisitionSourceDiagnostic[] = [];
  const data = trackerData as Readonly<Record<keyof AcquisitionSourceAssembly, unknown>>;

  validateItemAndRecipeRegistries(data, references, diagnostics);
  validateSourcedRegistries(data, references, diagnostics);
  validateVisibilityRegistries(data, references, diagnostics);
  validateRecipeCycles(data.recipes, diagnostics);

  diagnostics.sort(compareDiagnostics);
  if (diagnostics.length > 0) {
    throw new AcquisitionSourceValidationError(diagnostics);
  }
};

const compareDiagnostics = (
  left: AcquisitionSourceDiagnostic,
  right: AcquisitionSourceDiagnostic,
): number =>
  DIAGNOSTIC_ORDER[left.kind] - DIAGNOSTIC_ORDER[right.kind] ||
  compareStrings(left.targetId, right.targetId) ||
  compareStrings(left.fieldPath, right.fieldPath) ||
  compareStrings(left.message, right.message) ||
  compareStrings(left.sourcePath ?? "", right.sourcePath ?? "");

const reportRecipeCycle = (
  recipeId: string,
  stack: string[],
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const cycleStart = stack.indexOf(recipeId);
  const cycle = [...stack.slice(cycleStart), recipeId];
  diagnostics.push({
    fieldPath: `recipes.${recipeId}.sources`,
    kind: "recipe-cycle",
    message: `Recipe source cycle: ${cycle.join(" -> ")}`,
    targetId: recipeId,
  });
};

interface RecipeCycleTraversal {
  diagnostics: AcquisitionSourceDiagnostic[];
  resolved: Set<string>;
  stack: string[];
  visiting: Set<string>;
}

const visitRecipeDependencies = (
  recipeId: string,
  graph: ReadonlyMap<string, readonly string[]>,
  traversal: RecipeCycleTraversal,
): void => {
  const { resolved, stack, visiting } = traversal;
  visiting.add(recipeId);
  stack.push(recipeId);
  for (const dependency of graph.get(recipeId) ?? []) {
    findRecipeCycle(dependency, graph, traversal);
  }
  stack.pop();
  visiting.delete(recipeId);
  resolved.add(recipeId);
};

const findRecipeCycle = (
  recipeId: string,
  graph: ReadonlyMap<string, readonly string[]>,
  traversal: RecipeCycleTraversal,
): void => {
  const { diagnostics, resolved, stack, visiting } = traversal;
  if (resolved.has(recipeId)) {
    return;
  }
  if (visiting.has(recipeId)) {
    reportRecipeCycle(recipeId, stack, diagnostics);
    return;
  }

  visitRecipeDependencies(recipeId, graph, traversal);
};

const readDenseArrayElements = (value: unknown[]): undefined | unknown[] => {
  const values: unknown[] = [];
  for (let index = 0; index < value.length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index);
    if (descriptor?.enumerable !== true || !("value" in descriptor)) {
      return undefined;
    }
    values.push(descriptor.value);
  }
  return values;
};

const getDenseJsonArrayValues = (value: unknown): undefined | unknown[] => {
  if (
    !Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Array.prototype ||
    Object.getOwnPropertySymbols(value).length > 0
  ) {
    return undefined;
  }
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const values = readDenseArrayElements(value);
  if (!values) {
    return undefined;
  }
  const validDescriptors = Object.entries(descriptors).every(([key, descriptor]) => {
    if (key === "length") {
      return true;
    }
    const index = Number(key);
    return (
      Number.isInteger(index) &&
      index >= 0 &&
      index < value.length &&
      String(index) === key &&
      descriptor.enumerable === true &&
      "value" in descriptor
    );
  });
  return validDescriptors ? values : undefined;
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isJsonArray = (value: unknown[], active: Set<object>): boolean => {
  const entries = getDenseJsonArrayValues(value);
  if (!entries) {
    return false;
  }
  for (const entry of entries) {
    if (!isJsonValue(entry, active)) {
      return false;
    }
  }
  return true;
};

const isJsonRecord = (value: object, active: Set<object>): boolean => {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    return false;
  }
  if (!isRecord(value)) {
    return false;
  }
  return Object.values(Object.getOwnPropertyDescriptors(value)).every(
    (descriptor) =>
      descriptor.enumerable === true &&
      "value" in descriptor &&
      isJsonValue(descriptor.value, active),
  );
};

const isJsonValue = (value: unknown, active: Set<object>): boolean => {
  if (
    value === null ||
    typeof value === "boolean" ||
    typeof value === "string" ||
    isFiniteNumber(value)
  ) {
    return true;
  }
  if (typeof value !== "object" || active.has(value)) {
    return false;
  }
  active.add(value);
  try {
    if (Array.isArray(value)) {
      return isJsonArray(value, active);
    }
    return isJsonRecord(value, active);
  } finally {
    active.delete(value);
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const malformed = (
  message: string,
  { diagnostics, targetId, fieldPath, source }: DiagnosticTarget,
): void => {
  const provenance = source ? getSourceProvenance(source, fieldPath) : undefined;
  diagnostics.push({
    fieldPath,
    kind: "malformed-payload",
    message,
    ...(provenance
      ? { sourceFieldPath: provenance.fieldPath, sourcePath: provenance.sourcePath }
      : {}),
    targetId,
  });
};

const optionalNumber = (
  value: Record<string, unknown>,
  field: string,
  target: DiagnosticTarget,
): void => {
  if (field in value) {
    requireNumber(value, field, target);
  }
};

const optionalReference = (
  source: Record<string, unknown>,
  { field, kind }: ReferenceField,
  target: ReferenceTarget,
): void => {
  const { fieldPath } = target;
  if (!(field in source)) {
    return;
  }
  if (requireString(source, field, { ...target, source })) {
    reference(kind, source[field], { ...target, fieldPath: `${fieldPath}.${field}`, source });
  }
};

const optionalReferenceArray = (
  source: Record<string, unknown>,
  referenceField: ReferenceField,
  target: ReferenceTarget,
): void => {
  if (referenceField.field in source) {
    requiredReferenceArray(source, referenceField, target);
  }
};

const reference = (kind: AcquisitionReferenceKind, id: unknown, target: ReferenceTarget): void => {
  const { diagnostics, fieldPath, references, source, targetId } = target;
  if (typeof id !== "string") {
    malformed(`Expected a string ${referenceLabel(kind)} ID`, target);
    return;
  }
  const provenance = source ? getSourceProvenance(source, fieldPath) : undefined;
  if (references.isExcluded(kind, id)) {
    diagnostics.push({
      fieldPath,
      kind: "excluded-id-reference",
      message: `Excluded ${referenceLabel(kind)} ID "${id}" is still referenced`,
      ...(provenance
        ? { sourceFieldPath: provenance.fieldPath, sourcePath: provenance.sourcePath }
        : {}),
      targetId,
    });
  } else if (!references.has(kind, id)) {
    diagnostics.push({
      fieldPath,
      kind: "unresolved-reference",
      message: `Unknown ${referenceLabel(kind)} ID "${id}"`,
      ...(provenance
        ? { sourceFieldPath: provenance.fieldPath, sourcePath: provenance.sourcePath }
        : {}),
      targetId,
    });
  }
};

const referenceLabel = (kind: AcquisitionReferenceKind): string =>
  kind.replaceAll(/[A-Z]/gu, (character) => ` ${character.toLowerCase()}`);

const requiredReferenceArray = (
  source: Record<string, unknown>,
  { field, kind }: ReferenceField,
  target: ReferenceTarget,
): void => {
  const { fieldPath } = target;
  const ids = requireStringArray(source, field, { ...target, source });
  if (ids) {
    for (const [index, id] of ids.entries()) {
      reference(kind, id, { ...target, fieldPath: `${fieldPath}.${field}[${index}]`, source });
    }
  }
};

const requireNumber = (
  value: Record<string, unknown>,
  field: string,
  target: DiagnosticTarget,
): boolean => {
  const { fieldPath } = target;
  if (isFiniteNumber(value[field])) {
    return true;
  }
  malformed("Expected a finite number", { ...target, fieldPath: `${fieldPath}.${field}` });
  return false;
};

const requireString = <Field extends string>(
  value: Record<string, unknown>,
  field: Field,
  target: DiagnosticTarget,
): value is Record<Field, string> & Record<string, unknown> => {
  const { fieldPath } = target;
  if (typeof value[field] === "string") {
    return true;
  }
  malformed("Expected a string", { ...target, fieldPath: `${fieldPath}.${field}` });
  return false;
};

const requireStringArray = (
  value: Record<string, unknown>,
  field: string,
  target: DiagnosticTarget,
): string[] | undefined => {
  const { fieldPath } = target;
  const entries = getDenseJsonArrayValues(value[field]);
  if (entries?.every((entry) => typeof entry === "string") === true) {
    return entries;
  }
  malformed("Expected an array of strings", { ...target, fieldPath: `${fieldPath}.${field}` });
  return undefined;
};

interface ConditionValidationContext<
  SourceObject extends object | undefined,
> extends ReferenceTarget {
  active: Set<object>;
  source: SourceObject;
}

const validateAvailabilityAll = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  const conditions = getDenseJsonArrayValues(value.conditions);
  if (conditions) {
    for (let index = 0; index < conditions.length; index++) {
      validateAvailability(conditions[index], {
        ...target,
        fieldPath: `${fieldPath}.conditions[${index}]`,
      });
    }
  } else {
    malformed("Expected a dense JSON array of availability conditions", {
      ...target,
      fieldPath: `${fieldPath}.conditions`,
    });
  }
};

const validateAvailabilityDateUnlocked = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  if ("dateId" in value && requireString(value, "dateId", target)) {
    reference("date", value.dateId, { ...target, fieldPath: `${fieldPath}.dateId` });
  }
};

const validateAvailabilityGamePredicate = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  requireString(value, "predicate", target);
  if (!isJsonValue(value.value, new Set())) {
    malformed("Expected a JSON value", { ...target, fieldPath: `${fieldPath}.value` });
  }
};

const validateAvailabilityItemAcquired = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  reference("item", value.itemId, { ...target, fieldPath: `${fieldPath}.itemId` });
};

const validateAvailabilityHeartLevel = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  requireNumber(value, "level", target);
  if (requireString(value, "villagerId", target)) {
    reference("villager", value.villagerId, { ...target, fieldPath: `${fieldPath}.villagerId` });
  }
};

const validateAvailabilityMineFloor = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "floor", target);
};

const validateAvailabilityRenownLevel = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "level", target);
};

const validateAvailabilityNot = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  validateAvailability(value.condition, { ...target, fieldPath: `${fieldPath}.condition` });
};

const validateAvailabilityPerkUnlocked = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  if (requireString(value, "perkId", target)) {
    reference("perk", value.perkId, { ...target, fieldPath: `${fieldPath}.perkId` });
  }
};

const validateAvailabilityQuest = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  if (requireString(value, "questId", target)) {
    reference("quest", value.questId, { ...target, fieldPath: `${fieldPath}.questId` });
  }
  if (value.state !== "available" && value.state !== "completed") {
    malformed('Expected "available" or "completed"', {
      ...target,
      fieldPath: `${fieldPath}.state`,
    });
  }
};

const validateAvailabilityReachedSeason = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  if (requireString(value, "season", target) && !SEASON_VALUES.has(value.season)) {
    malformed(`Unknown season "${value.season}"`, { ...target, fieldPath: `${fieldPath}.season` });
  }
};

const validateAvailabilitySeason = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  const seasons = requireStringArray(value, "seasons", target);
  for (const [index, season] of (seasons ?? []).entries()) {
    if (!SEASON_VALUES.has(season)) {
      malformed(`Unknown season "${season}"`, {
        ...target,
        fieldPath: `${fieldPath}.seasons[${index}]`,
      });
    }
  }
};

const validateAvailabilitySkillLevel = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  requireNumber(value, "level", target);
  if (requireString(value, "skillId", target)) {
    reference("skill", value.skillId, { ...target, fieldPath: `${fieldPath}.skillId` });
  }
};

const validateAvailabilityTime = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "end", target);
  requireNumber(value, "start", target);
};

const validateAvailabilityWeather = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  const weathers = requireStringArray(value, "weathers", target);
  for (const [index, weather] of (weathers ?? []).entries()) {
    if (!WEATHER_VALUES.has(weather)) {
      malformed(`Unknown weather "${weather}"`, {
        ...target,
        fieldPath: `${fieldPath}.weathers[${index}]`,
      });
    }
  }
};

const validateAvailabilityDefault = (
  _value: Record<string, unknown>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  malformed("Expected a known availability type", { ...target, fieldPath: `${fieldPath}.type` });
};

const AVAILABILITY_VALIDATORS = new Map<
  string,
  (value: Record<string, unknown>, context: ConditionValidationContext<object>) => void
>([
  ["all", validateAvailabilityAll],
  ["any", validateAvailabilityAll],
  ["dateUnlocked", validateAvailabilityDateUnlocked],
  ["gamePredicate", validateAvailabilityGamePredicate],
  ["itemAcquired", validateAvailabilityItemAcquired],
  ["heartLevel", validateAvailabilityHeartLevel],
  ["mineFloor", validateAvailabilityMineFloor],
  ["renownLevel", validateAvailabilityRenownLevel],
  ["not", validateAvailabilityNot],
  ["perkUnlocked", validateAvailabilityPerkUnlocked],
  ["quest", validateAvailabilityQuest],
  ["reachedSeason", validateAvailabilityReachedSeason],
  ["season", validateAvailabilitySeason],
  ["skillLevel", validateAvailabilitySkillLevel],
  ["time", validateAvailabilityTime],
  ["weather", validateAvailabilityWeather],
]);

const AVAILABILITY_VALIDATORS_UNCONDITIONAL = new Set(["always", "hasUpperFloor", "isDating"]);

const validateConditionFields = (
  value: Record<string, unknown>,
  { label, allowedFields, type }: { allowedFields: readonly string[]; label: string; type: string },
  target: Pick<
    ConditionValidationContext<object | undefined>,
    "diagnostics" | "fieldPath" | "source" | "targetId"
  >,
): void => {
  const { fieldPath } = target;
  const allowed = new Set(["type", ...allowedFields]);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!allowed.has(key)) {
      malformed(`Unexpected field for ${type} ${label}`, {
        ...target,
        fieldPath: `${fieldPath}.${key}`,
      });
    }
  }
};

const dispatchAvailability = (
  type: unknown,
  value: Record<string, unknown>,
  context: ConditionValidationContext<object>,
): void => {
  if (typeof type === "string") {
    if (AVAILABILITY_VALIDATORS_UNCONDITIONAL.has(type)) {
      return;
    }
    const validate = AVAILABILITY_VALIDATORS.get(type);
    if (validate) {
      validate(value, context);
      return;
    }
  }
  validateAvailabilityDefault(value, context);
};

const isValidConditionObject = (
  value: unknown,
  kind: "availability" | "visibility",
  target: Omit<ConditionValidationContext<object | undefined>, "references">,
): value is Record<string, unknown> => {
  const { active } = target;
  if (!isRecord(value)) {
    malformed(
      kind === "availability"
        ? "Expected an availability object"
        : "Expected a visibility condition object",
      target,
    );
    return false;
  }
  if (active.has(value)) {
    malformed(`Expected an acyclic ${kind} tree`, target);
    return false;
  }
  return validateAvailabilityPropertyShape(value, target);
};

const validateAvailability = (value: unknown, target: ConditionValidationContext<object>): void => {
  const { active } = target;
  if (!isValidConditionObject(value, "availability", target)) {
    return;
  }
  const { type } = value;
  if (typeof type === "string" && hasKey(AVAILABILITY_FIELDS, type)) {
    validateConditionFields(
      value,
      { allowedFields: AVAILABILITY_FIELDS[type], label: "availability", type },
      target,
    );
  }
  active.add(value);
  try {
    dispatchAvailability(type, value, target);
  } finally {
    active.delete(value);
  }
};

const validateConditionProperty = (
  [key, descriptor]: [string, PropertyDescriptor],
  target: DiagnosticTarget,
): boolean => {
  const { fieldPath } = target;
  if (descriptor.enumerable !== true) {
    malformed("Expected an enumerable data property", {
      ...target,
      fieldPath: `${fieldPath}.${key}`,
    });
    return false;
  }
  if (!("value" in descriptor)) {
    malformed("Expected a data property", { ...target, fieldPath: `${fieldPath}.${key}` });
    return false;
  }
  return true;
};

const validateAvailabilityPropertyShape = (
  value: Record<string, unknown>,
  target: DiagnosticTarget,
): boolean => {
  let valid = true;
  if (Object.getOwnPropertySymbols(value).length > 0) {
    malformed("Expected a condition object without symbol properties", target);
    valid = false;
  }
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    valid = validateConditionProperty([key, descriptor], target) && valid;
  }
  return valid;
};

const validateCommonSourceFields = (
  source: Record<string, unknown>,
  target: ReferenceTarget,
): void => {
  const { diagnostics, fieldPath, targetId } = target;
  if ("availability" in source) {
    validateAvailability(source.availability, {
      ...target,
      active: new Set(),
      fieldPath: `${fieldPath}.availability`,
      source,
    });
  }
  if ("weight" in source && !isFiniteNumber(source.weight)) {
    malformed("Expected a finite number", {
      diagnostics,
      fieldPath: `${fieldPath}.weight`,
      source,
      targetId,
    });
  }
  if ("cost" in source) {
    validateCost(source.cost, { diagnostics, fieldPath: `${fieldPath}.cost`, source, targetId });
  }
  if ("visibility" in source) {
    validateVisibility(source.visibility, {
      ...target,
      active: new Set(),
      fieldPath: `${fieldPath}.visibility`,
      source,
    });
  }
};

const validateCost = (value: unknown, target: DiagnosticTarget): void => {
  if (!isFiniteNumber(value)) {
    malformed("Expected a finite number for cost", target);
  }
};

const validateEntitySources = (
  entity: Record<string, unknown>,
  {
    targetId,
    entityPath,
    options,
  }: { entityPath: string; options: EntityCollectionOptions; targetId: string },
  {
    references,
    diagnostics,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "references">,
): void => {
  const entitySources = entity.sources;
  if (!Array.isArray(entitySources)) {
    malformed("Expected an array of acquisition sources", {
      diagnostics,
      fieldPath: `${entityPath}.sources`,
      targetId,
    });
    return;
  }
  if (hasText(options.missingSourceLabel) && entitySources.length === 0) {
    diagnostics.push({
      fieldPath: `${entityPath}.sources`,
      kind: "missing-source",
      message: `${options.missingSourceLabel} "${targetId}" has no acquisition sources`,
      targetId,
    });
  }
  for (const [index, source] of entitySources.entries()) {
    validateSource(source, {
      diagnostics,
      fieldPath: `${entityPath}.sources[${index}]`,
      references,
      targetId,
    });
  }
};

const validateEntities = (
  collectionPath: string,
  entities: unknown,
  { references, diagnostics, options = {} }: EntityValidationContext,
): void => {
  const record = requireRecord(entities, {
    diagnostics,
    fieldPath: collectionPath,
    targetId: collectionPath,
  });
  if (!record) {
    return;
  }
  const validateTarget = (targetId: string, entity: unknown): void => {
    const entityPath = `${collectionPath}.${targetId}`;
    if (options.selfKind) {
      reference(options.selfKind, targetId, {
        diagnostics,
        fieldPath: entityPath,
        references,
        targetId,
      });
    }
    if (!isRecord(entity)) {
      malformed("Expected an entity object", { diagnostics, fieldPath: entityPath, targetId });
      return;
    }
    validateEntityVisibility(entity, { diagnostics, entityPath, references, targetId });
    validateEntitySources(entity, { entityPath, options, targetId }, { diagnostics, references });
  };
  for (const [targetId, entity] of sortedEntries(record)) {
    validateTarget(targetId, entity);
  }
};

const validateReachedDay = (
  source: Record<string, unknown>,
  { targetId, fieldPath, diagnostics }: DiagnosticTarget,
): void => {
  if (isRecord(source.triggerDate)) {
    requireNumber(source.triggerDate, "day", {
      diagnostics,
      fieldPath: `${fieldPath}.triggerDate`,
      source,
      targetId,
    });
    requireString(source.triggerDate, "season", {
      diagnostics,
      fieldPath: `${fieldPath}.triggerDate`,
      source,
      targetId,
    });
    optionalNumber(source.triggerDate, "year", {
      diagnostics,
      fieldPath: `${fieldPath}.triggerDate`,
      source,
      targetId,
    });
  } else {
    malformed("Expected a reached date", {
      diagnostics,
      fieldPath: `${fieldPath}.triggerDate`,
      source,
      targetId,
    });
  }
};

const buildRecipeDependencyGraph = (recipes: Record<string, unknown>): Map<string, string[]> => {
  const graph = new Map<string, string[]>();
  for (const [recipeId, recipe] of Object.entries(recipes)) {
    const recipeSources = isRecord(recipe) ? recipe.sources : undefined;
    const dependencies = (Array.isArray(recipeSources) ? recipeSources : [])
      .filter((source) => isRecord(source))
      .flatMap((source) =>
        source.type === "recipe" && typeof source.recipeId === "string" ? [source.recipeId] : [],
      )
      .filter((dependency) => dependency in recipes)
      .toSorted((left, right) => compareStrings(left, right));
    graph.set(recipeId, dependencies);
  }
  return graph;
};

const validateRecipeCycles = (
  recipes: unknown,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  // Shape problems are reported by validateEntities; cycle detection only follows valid edges.
  if (!isRecord(recipes)) {
    return;
  }
  const graph = buildRecipeDependencyGraph(recipes);

  const traversal: RecipeCycleTraversal = {
    diagnostics,
    resolved: new Set(),
    stack: [],
    visiting: new Set(),
  };
  for (const recipeId of [...graph.keys()].toSorted((left, right) => compareStrings(left, right))) {
    findRecipeCycle(recipeId, graph, traversal);
  }
};

const validateSourceFields = (
  source: Record<string, unknown>,
  type: keyof typeof SOURCE_FIELDS,
  {
    targetId,
    fieldPath,
    diagnostics,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "fieldPath" | "targetId">,
): void => {
  const allowedFields = new Set([
    "type",
    ...SOURCE_FIELDS[type],
    ...(type === "chicken_statue" ? ["cost", "unlockCondition"] : []),
    ...(type === "default" ? [] : SOURCE_DETAIL_FIELDS),
  ]);
  for (const field of Object.keys(source)) {
    if (!allowedFields.has(field)) {
      malformed(`Unexpected field for ${type} source`, {
        diagnostics,
        fieldPath: `${fieldPath}.${field}`,
        source,
        targetId,
      });
    }
  }
};

const validateSource = (source: unknown, target: ReferenceTarget): void => {
  const { diagnostics, fieldPath, targetId } = target;
  if (!isRecord(source)) {
    malformed("Expected an acquisition source object", target);
    return;
  }
  if (typeof source.type !== "string" || !hasKey(SOURCE_FIELDS, source.type)) {
    malformed("Expected a known acquisition source type", {
      diagnostics,
      fieldPath: `${fieldPath}.type`,
      source,
      targetId,
    });
    return;
  }

  validateSourceFields(source, source.type, target);

  validateCommonSourceFields(source, target);
  validateVariantFields(source, target);
};

const validateTriggeredItem = (source: Record<string, unknown>, target: ReferenceTarget): void => {
  const { fieldPath } = target;
  if (requireString(source, "triggerItemId", { ...target, source })) {
    reference("item", source.triggerItemId, {
      ...target,
      fieldPath: `${fieldPath}.triggerItemId`,
      source,
    });
  }
};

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

const validateSourceDate = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["dateId", "date"]);
};

const validateSourceCutscene = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["cutsceneId", "cutscene"]);
  if (!(CUTSCENE_SOURCE_IDS as readonly unknown[]).includes(source.cutsceneId)) {
    malformed("Expected a reviewed cutscene id", {
      diagnostics,
      fieldPath: `${fieldPath}.cutsceneId`,
      source,
      targetId,
    });
  }
};

const validateSourceDateInspiration = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["itemId", "item"]);
};

const validateSourceDateInspirationDrop = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["dateId", "date"]);
  if (!(DATE_INSPIRATION_DROP_ACTIVITIES as readonly unknown[]).includes(source.activity)) {
    malformed("Expected a date inspiration drop activity", {
      diagnostics,
      fieldPath: `${fieldPath}.activity`,
      source,
      targetId,
    });
  } else if (source.activity === "mines_chest") {
    if ("locationId" in source) {
      malformed("A Mines chest drop has no location", {
        diagnostics,
        fieldPath: `${fieldPath}.locationId`,
        source,
        targetId,
      });
    }
  } else {
    stringReferences.push(["locationId", "location"]);
  }
};

const validateSourceDive = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  optionalReferenceArray(source, { field: "waterTypes", kind: "waterType" }, target);
};

const validateSourceDonateItem = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  validateTriggeredItem(source, target);
};

const validateSourceEquipment = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["itemId", "item"]);
};

const validateSourceFestival = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  const { stringReferences } = target;
  stringReferences.push(["festivalId", "festival"]);
  optionalReference(source, { field: "storeId", kind: "store" }, target);
};

const validateSourceFestivalActivity = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["activityId", "activity"], ["festivalId", "festival"]);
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

const validateSourceMuseumDonation = (
  _source: Record<string, unknown>,
  { requiredNumbers, stringReferences }: VariantValidationContext,
): void => {
  requiredNumbers.push("setCount");
  stringReferences.push(["wingId", "wing"]);
};

const validateSourcePerk = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["perkId", "perk"]);
};

const validateSourcePerkDrop = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["perkId", "perk"]);
  if (source.activity !== "crop_harvest") {
    malformed('Expected "crop_harvest"', {
      diagnostics,
      fieldPath: `${fieldPath}.activity`,
      source,
      targetId,
    });
  }
};

const validateSourceProposal = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["villagerId", "villager"]);
};

const validateSourceQuest = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  const { diagnostics, fieldPath, stringReferences, targetId } = target;
  stringReferences.push(["questId", "quest"]);
  optionalReference(source, { field: "challengeRecipeId", kind: "recipe" }, target);
  optionalReference(source, { field: "choiceId", kind: "dialogueChoice" }, target);
  optionalReference(source, { field: "requestedItemId", kind: "item" }, target);
  optionalReference(source, { field: "questType", kind: "questType" }, target);
  if (source.trigger !== "completion" && source.trigger !== "dialogue_choice") {
    malformed("Expected a quest trigger", {
      diagnostics,
      fieldPath: `${fieldPath}.trigger`,
      source,
      targetId,
    });
  }
};

const validateSourceReachDay = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  validateReachedDay(source, target);
};

const validateSourceLetter = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["letterId", "letter"]);
  if (source.trigger !== "birthday" && source.trigger !== "condition") {
    malformed("Expected a letter trigger", {
      diagnostics,
      fieldPath: `${fieldPath}.trigger`,
      source,
      targetId,
    });
  }
};

const validateSourceRecipe = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["recipeId", "recipe"]);
};

const validateSourceRenown = (
  _source: Record<string, unknown>,
  { requiredNumbers }: VariantValidationContext,
): void => {
  requiredNumbers.push("level");
};

const validateSourceScrollBundle = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["bundleItemId", "item"], ["storeId", "store"]);
};

const validateSourceSpouseGift = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["villagerId", "villager"]);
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

const SOURCE_VALIDATORS = new Map<
  string,
  (source: Record<string, unknown>, context: VariantValidationContext) => void
>([
  ["animal_product", validateSourceAnimalProduct],
  ["artifact_dig", validateSourceArtifactDig],
  ["bug_catch", validateSourceArtifactDig],
  ["forage", validateSourceArtifactDig],
  ["artifact_replicator", validateSourceArtifactReplicator],
  ["bait_fish", validateSourceBaitFish],
  ["fish_trap", validateSourceBaitFish],
  ["chicken_statue", validateSourceChickenStatue],
  ["crop", validateSourceCrop],
  ["date", validateSourceDate],
  ["cutscene", validateSourceCutscene],
  ["date_inspiration", validateSourceDateInspiration],
  ["date_inspiration_drop", validateSourceDateInspirationDrop],
  ["dive", validateSourceDive],
  ["fish", validateSourceDive],
  ["donate_item", validateSourceDonateItem],
  ["ship_item", validateSourceDonateItem],
  ["equipment", validateSourceEquipment],
  ["festival", validateSourceFestival],
  ["festival_activity", validateSourceFestivalActivity],
  ["mine", validateSourceMine],
  ["mine_floor", validateSourceMineFloor],
  ["mine_fish", validateSourceMineFish],
  ["mines_chest", validateSourceMinesChest],
  ["mines_dig_site", validateSourceMinesDigSite],
  ["monster", validateSourceMonster],
  ["monster_feed", validateSourceMonster],
  ["museum_donation", validateSourceMuseumDonation],
  ["perk", validateSourcePerk],
  ["ritual_chamber", validateSourcePerk],
  ["perk_drop", validateSourcePerkDrop],
  ["proposal", validateSourceProposal],
  ["quest", validateSourceQuest],
  ["reach_day", validateSourceReachDay],
  ["letter", validateSourceLetter],
  ["recipe", validateSourceRecipe],
  ["renown", validateSourceRenown],
  ["scroll_bundle", validateSourceScrollBundle],
  ["spouseGift", validateSourceSpouseGift],
  ["station", validateSourceStation],
  ["secret_chest", validateSourceSecretChest],
  ["store", validateSourceStore],
  ["treasure_chest", validateSourceTreasureChest],
  ["tree", validateSourceTree],
  ["upgrade", validateSourceUpgrade],
  ["horse_statue", validateSourceHorseStatue],
]);

const validateCollectedSourceFields = (
  source: Record<string, unknown>,
  target: VariantValidationContext,
): void => {
  const { fieldPath, requiredNumbers, requiredStrings, stringReferences } = target;
  for (const [field, kind] of stringReferences) {
    if (requireString(source, field, { ...target, source })) {
      reference(kind, source[field], { ...target, fieldPath: `${fieldPath}.${field}`, source });
    }
  }
  for (const field of requiredNumbers) {
    requireNumber(source, field, { ...target, source });
  }
  for (const field of requiredStrings) {
    requireString(source, field, { ...target, source });
  }
};

const validateVariantFields = (source: Record<string, unknown>, target: ReferenceTarget): void => {
  const { diagnostics, fieldPath, references, targetId } = target;
  const stringReferences: [string, AcquisitionReferenceKind][] = [];
  const requiredNumbers: string[] = [];
  const requiredStrings: string[] = [];

  if (typeof source.type === "string") {
    SOURCE_VALIDATORS.get(source.type)?.(source, {
      diagnostics,
      fieldPath,
      references,
      requiredNumbers,
      requiredStrings,
      stringReferences,
      targetId,
    });
  }

  validateCollectedSourceFields(source, {
    ...target,
    requiredNumbers,
    requiredStrings,
    stringReferences,
  });
};

const requireRecord = (
  value: unknown,
  target: DiagnosticTarget,
): Record<string, unknown> | undefined => {
  if (isRecord(value)) {
    return value;
  }
  malformed("Expected an object", target);
  return undefined;
};

const sortedEntries = (record: Record<string, unknown>): [string, unknown][] =>
  Object.entries(record).toSorted(([left], [right]) => compareStrings(left, right));

/** Checks a required array of ID strings and resolves each one; non-strings are malformed. */
const validateIdArray = (
  value: unknown,
  kind: AcquisitionReferenceKind,
  target: IdArrayValidationContext,
): void => {
  const { fieldPath, nonEmpty } = target;
  const entries = getDenseJsonArrayValues(value);
  if (!entries) {
    malformed("Expected an array of IDs", target);
    return;
  }
  if (nonEmpty && entries.length === 0) {
    malformed("Expected at least one ID", target);
  }
  for (const [index, id] of entries.entries()) {
    reference(kind, id, { ...target, fieldPath: `${fieldPath}[${index}]` });
  }
};

const validateAlmanacCategoryVisibility = (
  categoryRecord: Record<string, unknown>,
  { categoryId, categoryPath }: { categoryId: string; categoryPath: string },
  {
    references,
    diagnostics,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "references">,
): void => {
  if (categoryRecord.visibility !== undefined) {
    validateVisibility(categoryRecord.visibility, {
      active: new Set(),
      diagnostics,
      fieldPath: `${categoryPath}.visibility`,
      references,
      source: undefined,
      targetId: categoryId,
    });
  }
};

const getAlmanacEntries = (
  categoryRecord: Record<string, unknown>,
  { categoryId, categoryPath }: { categoryId: string; categoryPath: string },
  diagnostics: AcquisitionSourceDiagnostic[],
): undefined | unknown[] => {
  const entries = getDenseJsonArrayValues(categoryRecord.items);
  if (!entries) {
    malformed("Expected an array of almanac entries", {
      diagnostics,
      fieldPath: `${categoryPath}.items`,
      targetId: categoryId,
    });
    return undefined;
  }
  return entries;
};

const validateAlmanacEntry = (
  entry: unknown,
  { categoryId, entryPath }: { categoryId: string; entryPath: string },
  {
    diagnostics,
    references,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "references">,
): void => {
  const entryRecord = requireRecord(entry, {
    diagnostics,
    fieldPath: entryPath,
    targetId: categoryId,
  });
  if (!entryRecord) {
    return;
  }
  validateIdArray(entryRecord.itemIds, "item", {
    diagnostics,
    fieldPath: `${entryPath}.itemIds`,
    nonEmpty: true,
    references,
    targetId: categoryId,
  });
  if ("recipeId" in entryRecord) {
    reference("recipe", entryRecord.recipeId, {
      diagnostics,
      fieldPath: `${entryPath}.recipeId`,
      references,
      targetId: categoryId,
    });
  }
};

const validateAlmanac = (
  almanac: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const categories = requireRecord(almanac, {
    diagnostics,
    fieldPath: "almanac",
    targetId: "almanac",
  });
  if (!categories) {
    return;
  }
  const validateCategory = (categoryId: string, category: unknown): void => {
    const categoryPath = `almanac.${categoryId}`;
    const categoryRecord = requireRecord(category, {
      diagnostics,
      fieldPath: categoryPath,
      targetId: categoryId,
    });
    if (!categoryRecord) {
      return;
    }
    validateAlmanacCategoryVisibility(
      categoryRecord,
      { categoryId, categoryPath },
      { diagnostics, references },
    );
    const entries = getAlmanacEntries(categoryRecord, { categoryId, categoryPath }, diagnostics);
    if (!entries) {
      return;
    }

    for (const [index, entry] of entries.entries()) {
      validateAlmanacEntry(
        entry,
        { categoryId, entryPath: `${categoryPath}.items[${index}]` },
        { diagnostics, references },
      );
    }
  };
  for (const [categoryId, category] of sortedEntries(categories)) {
    validateCategory(categoryId, category);
  }
};

const validateAnimals = (
  animals: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const record = requireRecord(animals, { diagnostics, fieldPath: "animals", targetId: "animals" });
  if (!record) {
    return;
  }
  const validateAnimal = (animalId: string, animal: unknown): void => {
    const animalPath = `animals.${animalId}`;
    reference("animal", animalId, {
      diagnostics,
      fieldPath: animalPath,
      references,
      targetId: animalId,
    });
    const animalRecord = requireRecord(animal, {
      diagnostics,
      fieldPath: animalPath,
      targetId: animalId,
    });
    if (!animalRecord) {
      return;
    }
    validateEntityVisibility(animalRecord, {
      diagnostics,
      entityPath: animalPath,
      references,
      targetId: animalId,
    });
    validateEntities(`${animalPath}.cosmetics`, animalRecord.cosmetics, {
      diagnostics,
      references,
    });
  };
  for (const [animalId, animal] of sortedEntries(record)) {
    validateAnimal(animalId, animal);
  }
};

const validateCategoryVisibility = (
  categoryVisibility: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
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
  entity: Record<string, unknown>,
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

const validateMuseum = (
  museum: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const wings = requireRecord(museum, { diagnostics, fieldPath: "museum", targetId: "museum" });
  if (!wings) {
    return;
  }
  const validateWing = (wingId: string, wing: unknown): void => {
    const wingRecord = requireRecord(wing, {
      diagnostics,
      fieldPath: `museum.${wingId}`,
      targetId: wingId,
    });
    if (!wingRecord) {
      return;
    }
    const sets = requireRecord(wingRecord.sets, {
      diagnostics,
      fieldPath: `museum.${wingId}.sets`,
      targetId: wingId,
    });
    if (!sets) {
      return;
    }
    const validateSet = (setId: string, set: unknown): void => {
      const setPath = `museum.${wingId}.sets.${setId}`;
      const setRecord = requireRecord(set, { diagnostics, fieldPath: setPath, targetId: setId });
      if (!setRecord) {
        return;
      }
      validateIdArray(setRecord.items, "item", {
        diagnostics,
        fieldPath: `${setPath}.items`,
        nonEmpty: true,
        references,
        targetId: setId,
      });
    };
    for (const [setId, set] of sortedEntries(sets)) {
      validateSet(setId, set);
    }
  };
  for (const [wingId, wing] of sortedEntries(wings)) {
    validateWing(wingId, wing);
  }
};

const validateMount = (
  mount: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const record = requireRecord(mount, { diagnostics, fieldPath: "mount", targetId: "mount" });
  if (!record) {
    return;
  }
  validateEntities("mount.appearances", record.appearances, { diagnostics, references });
  validateEntities("mount.perks", record.perks, { diagnostics, references });
};

const validatePets = (
  pets: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const record = requireRecord(pets, { diagnostics, fieldPath: "pets", targetId: "pets" });
  if (!record) {
    return;
  }
  validateEntities("pets.cosmetics", record.cosmetics, { diagnostics, references });
  validateEntities("pets.skins", record.skins, { diagnostics, references });
};

const validateHeartLevelChanges = (
  value: unknown,
  { questId, fieldPath }: { fieldPath: string; questId: string },
  {
    references,
    diagnostics,
  }: Pick<ConditionValidationContext<object>, "diagnostics" | "references">,
): void => {
  const changes = getDenseJsonArrayValues(value);
  if (!changes) {
    malformed("Expected an array of changes", { diagnostics, fieldPath, targetId: questId });
    return;
  }
  const validateChange = (index: number, change: unknown): void => {
    const changePath = `${fieldPath}[${index}]`;
    const changeRecord = requireRecord(change, {
      diagnostics,
      fieldPath: changePath,
      targetId: questId,
    });
    if (!changeRecord) {
      return;
    }
    requireNumber(changeRecord, "level", { diagnostics, fieldPath: changePath, targetId: questId });
    reference("villager", changeRecord.villagerId, {
      diagnostics,
      fieldPath: `${changePath}.villagerId`,
      references,
      targetId: questId,
    });
  };
  for (const [index, change] of changes.entries()) {
    validateChange(index, change);
  }
};

const hasQuestField = (
  quest: Record<string, unknown>,
  rule: QuestFieldRule,
  {
    questId,
    fieldPath,
    diagnostics,
  }: { diagnostics: AcquisitionSourceDiagnostic[]; fieldPath: string; questId: string },
): boolean => {
  if (!(rule.field in quest)) {
    if (rule.required) {
      malformed("Expected a value", { diagnostics, fieldPath, targetId: questId });
    }
    return false;
  }
  return true;
};

const validateRuleValue = (
  quest: Record<string, unknown>,
  { rule, value }: { rule: QuestFieldRule; value: unknown },
  {
    diagnostics,
    fieldPath,
    questId,
    questPath,
    references,
  }: {
    diagnostics: AcquisitionSourceDiagnostic[];
    fieldPath: string;
    questId: string;
    questPath: string;
    references: AcquisitionReferenceIndex;
  },
): void => {
  switch (rule.type) {
    case "heartLevelChanges": {
      validateHeartLevelChanges(value, { fieldPath, questId }, { diagnostics, references });
      return;
    }
    case "number": {
      requireNumber(quest, rule.field, { diagnostics, fieldPath: questPath, targetId: questId });
      return;
    }
    case "reference": {
      reference(rule.kind, value, { diagnostics, fieldPath, references, targetId: questId });
    }
  }
};

const validateQuestFields = (
  quest: Record<string, unknown>,
  rules: readonly QuestFieldRule[],
  target: QuestValidationTarget,
): void => {
  const { diagnostics, questId, questPath } = target;
  const validateField = (rule: QuestFieldRule): void => {
    const fieldPath = `${questPath}.${rule.field}`;
    if (!hasQuestField(quest, rule, { diagnostics, fieldPath, questId })) {
      return;
    }
    const value = quest[rule.field];
    validateRuleValue(quest, { rule, value }, { ...target, fieldPath });
  };
  for (const rule of rules) {
    validateField(rule);
  }
};

const validateQuests = (
  quests: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const groups = requireRecord(quests, { diagnostics, fieldPath: "quests", targetId: "quests" });
  if (!groups) {
    return;
  }
  const validateGroup = (questType: string, group: unknown): void => {
    const groupPath = `quests.${questType}`;
    if (!hasKey(QUEST_FIELDS, questType)) {
      malformed("Expected a known quest type", {
        diagnostics,
        fieldPath: groupPath,
        targetId: questType,
      });
      return;
    }
    validateEntities(groupPath, group, { diagnostics, options: { selfKind: "quest" }, references });
    const questRecords = isRecord(group) ? group : {};
    const validateQuest = (questId: string, quest: unknown): void => {
      if (!isRecord(quest)) {
        return;
      }
      if (quest.startCondition !== undefined) {
        validateAvailability(quest.startCondition, {
          active: new Set(),
          diagnostics,
          fieldPath: `${groupPath}.${questId}.startCondition`,
          references,
          source: quest,
          targetId: questId,
        });
      }
      validateQuestFields(quest, QUEST_FIELDS[questType], {
        diagnostics,
        questId,
        questPath: `${groupPath}.${questId}`,
        references,
      });
    };
    for (const [questId, quest] of sortedEntries(questRecords)) {
      validateQuest(questId, quest);
    }
  };
  for (const [questType, group] of sortedEntries(groups)) {
    validateGroup(questType, group);
  }
};

const validateSpells = (
  mines: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const record = requireRecord(mines, { diagnostics, fieldPath: "mines", targetId: "mines" });
  if (!record) {
    return;
  }
  validateEntities("mines.spells", record.spells, { diagnostics, references });
};

const visibilityReference = (
  value: Record<string, unknown>,
  { field, kind }: { field: string; kind: AcquisitionReferenceKind },
  target: ConditionValidationContext<object | undefined>,
): void => {
  const { fieldPath } = target;
  if (requireString(value, field, target)) {
    reference(kind, value[field], { ...target, fieldPath: `${fieldPath}.${field}` });
  }
};

const validateVisibilityAnd = (
  value: Record<string, unknown>,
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
  value: Record<string, unknown>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "level", target);
  visibilityReference(value, { field: "villagerId", kind: "villager" }, target);
};

const validateVisibilityMarried = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "villagerId", kind: "villager" }, target);
};

const validateVisibilityMineFloor = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "floor", target);
};

const validateVisibilityPerkUnlocked = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "perkId", kind: "perk" }, target);
};

const validateVisibilityQuestAvailable = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "questId", kind: "quest" }, target);
};

const validateVisibilityStation = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(value, { field: "stationId", kind: "station" }, target);
};

const validateVisibilityReachedSeason = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  const { fieldPath } = target;
  if (requireString(value, "season", target) && !SEASON_VALUES.has(value.season)) {
    malformed(`Unknown season "${value.season}"`, { ...target, fieldPath: `${fieldPath}.season` });
  }
};

const validateVisibilityRenownLevel = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "level", target);
};

const validateVisibilitySkillLevel = (
  value: Record<string, unknown>,
  target: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "level", target);
  visibilityReference(value, { field: "skillId", kind: "skill" }, target);
};

type VisibilityValidator = (
  value: Record<string, unknown>,
  context: ConditionValidationContext<object | undefined>,
) => void;

/** For the types that hold no data, so there's nothing to check. */
const noVisibilityFields: VisibilityValidator = () => {};

/** Every visibility type needs an entry, so a new one can't skip validation unnoticed. */
const VISIBILITY_VALIDATORS: Record<keyof typeof VISIBILITY_FIELDS, VisibilityValidator> = {
  always: noVisibilityFields,
  and: validateVisibilityAnd,
  hasUpperFloor: noVisibilityFields,
  heartLevel: validateVisibilityHeartLevel,
  isDating: noVisibilityFields,
  married: validateVisibilityMarried,
  mineFloor: validateVisibilityMineFloor,
  or: validateVisibilityAnd,
  perkUnlocked: validateVisibilityPerkUnlocked,
  questAvailable: validateVisibilityQuestAvailable,
  questCompleted: validateVisibilityQuestAvailable,
  reachedSeason: validateVisibilityReachedSeason,
  renownLevel: validateVisibilityRenownLevel,
  skillLevel: validateVisibilitySkillLevel,
  station: validateVisibilityStation,
  villagerKnown: validateVisibilityMarried,
};

const runVisibilityValidator = (
  type: keyof typeof VISIBILITY_FIELDS,
  value: Record<string, unknown>,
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

export { AcquisitionSourceValidationError, validateAcquisitionSources };
export type {
  AcquisitionSourceAssembly,
  AcquisitionSourceDiagnostic,
  AcquisitionSourceDiagnosticKind,
};
