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
  validateEntities("cosmetics", data.cosmetics, references, diagnostics, {
    missingSourceLabel: "Cosmetic",
    selfKind: "cosmetic",
  });
  validateEntities("items", data.items, references, diagnostics, {
    missingSourceLabel: "Item",
    selfKind: "item",
  });
  validateEntities("recipes", data.recipes, references, diagnostics, {
    missingSourceLabel: "Recipe",
    selfKind: "recipe",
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
  validateVisibilityOnly("stores", data.stores, references, diagnostics);
  validateVisibilityOnly("villagers", data.villagers, references, diagnostics);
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

const visitRecipeDependencies = (
  recipeId: string,
  graph: ReadonlyMap<string, readonly string[]>,
  {
    visiting,
    resolved,
    stack,
    diagnostics,
  }: {
    diagnostics: AcquisitionSourceDiagnostic[];
    resolved: Set<string>;
    stack: string[];
    visiting: Set<string>;
  },
): void => {
  visiting.add(recipeId);
  stack.push(recipeId);
  for (const dependency of graph.get(recipeId) ?? []) {
    findRecipeCycle(dependency, graph, visiting, resolved, stack, diagnostics);
  }
  stack.pop();
  visiting.delete(recipeId);
  resolved.add(recipeId);
};

const findRecipeCycle = (
  recipeId: string,
  graph: ReadonlyMap<string, readonly string[]>,
  visiting: Set<string>,
  resolved: Set<string>,
  stack: string[],
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if (resolved.has(recipeId)) {
    return;
  }
  if (visiting.has(recipeId)) {
    reportRecipeCycle(recipeId, stack, diagnostics);
    return;
  }

  visitRecipeDependencies(recipeId, graph, { diagnostics, resolved, stack, visiting });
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
  diagnostics: AcquisitionSourceDiagnostic[],
  targetId: string,
  fieldPath: string,
  message: string,
  source: object | undefined,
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
  targetId: string,
  fieldPath: string,
  source: object,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if (field in value) {
    requireNumber(value, field, targetId, fieldPath, source, diagnostics);
  }
};

const optionalReference = (
  source: Record<string, unknown>,
  field: string,
  kind: AcquisitionReferenceKind,
  targetId: string,
  fieldPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if (!(field in source)) {
    return;
  }
  if (requireString(source, field, targetId, fieldPath, source, diagnostics)) {
    reference(
      diagnostics,
      references,
      kind,
      source[field],
      targetId,
      `${fieldPath}.${field}`,
      source,
    );
  }
};

const optionalReferenceArray = (
  source: Record<string, unknown>,
  field: string,
  kind: AcquisitionReferenceKind,
  targetId: string,
  fieldPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if (!(field in source)) {
    return;
  }
  const ids = requireStringArray(source, field, targetId, fieldPath, source, diagnostics);
  if (ids) {
    for (const [index, id] of ids.entries()) {
      reference(
        diagnostics,
        references,
        kind,
        id,
        targetId,
        `${fieldPath}.${field}[${index}]`,
        source,
      );
    }
  }
};

const reference = (
  diagnostics: AcquisitionSourceDiagnostic[],
  references: AcquisitionReferenceIndex,
  kind: AcquisitionReferenceKind,
  id: unknown,
  targetId: string,
  fieldPath: string,
  source?: object,
): void => {
  if (typeof id !== "string") {
    malformed(
      diagnostics,
      targetId,
      fieldPath,
      `Expected a string ${referenceLabel(kind)} ID`,
      source,
    );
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
  field: string,
  kind: AcquisitionReferenceKind,
  targetId: string,
  fieldPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const ids = requireStringArray(source, field, targetId, fieldPath, source, diagnostics);
  if (ids) {
    for (const [index, id] of ids.entries()) {
      reference(
        diagnostics,
        references,
        kind,
        id,
        targetId,
        `${fieldPath}.${field}[${index}]`,
        source,
      );
    }
  }
};

const requireNumber = (
  value: Record<string, unknown>,
  field: string,
  targetId: string,
  fieldPath: string,
  source: object | undefined,
  diagnostics: AcquisitionSourceDiagnostic[],
): boolean => {
  if (isFiniteNumber(value[field])) {
    return true;
  }
  malformed(diagnostics, targetId, `${fieldPath}.${field}`, "Expected a finite number", source);
  return false;
};

const requireString = <Field extends string>(
  value: Record<string, unknown>,
  field: Field,
  targetId: string,
  fieldPath: string,
  source: object | undefined,
  diagnostics: AcquisitionSourceDiagnostic[],
): value is Record<Field, string> & Record<string, unknown> => {
  if (typeof value[field] === "string") {
    return true;
  }
  malformed(diagnostics, targetId, `${fieldPath}.${field}`, "Expected a string", source);
  return false;
};

const requireStringArray = (
  value: Record<string, unknown>,
  field: string,
  targetId: string,
  fieldPath: string,
  source: object | undefined,
  diagnostics: AcquisitionSourceDiagnostic[],
): string[] | undefined => {
  const entries = getDenseJsonArrayValues(value[field]);
  if (entries?.every((entry) => typeof entry === "string") === true) {
    return entries;
  }
  malformed(diagnostics, targetId, `${fieldPath}.${field}`, "Expected an array of strings", source);
  return undefined;
};

interface ConditionValidationContext<SourceObject extends object | undefined> {
  active: Set<object>;
  diagnostics: AcquisitionSourceDiagnostic[];
  fieldPath: string;
  references: AcquisitionReferenceIndex;
  source: SourceObject;
  targetId: string;
}

const validateAvailabilityAll = (
  value: Record<string, unknown>,
  {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  }: ConditionValidationContext<object>,
): void => {
  const conditions = getDenseJsonArrayValues(value.conditions);
  if (conditions) {
    for (let index = 0; index < conditions.length; index++) {
      validateAvailability(
        conditions[index],
        targetId,
        `${fieldPath}.conditions[${index}]`,
        source,
        references,
        diagnostics,
        active,
      );
    }
  } else {
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.conditions`,
      "Expected a dense JSON array of availability conditions",
      source,
    );
  }
};

const validateAvailabilityDateUnlocked = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, references, source, targetId }: ConditionValidationContext<object>,
): void => {
  if (
    "dateId" in value &&
    requireString(value, "dateId", targetId, fieldPath, source, diagnostics)
  ) {
    reference(
      diagnostics,
      references,
      "date",
      value.dateId,
      targetId,
      `${fieldPath}.dateId`,
      source,
    );
  }
};

const validateAvailabilityGamePredicate = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object>,
): void => {
  requireString(value, "predicate", targetId, fieldPath, source, diagnostics);
  if (!isJsonValue(value.value, new Set())) {
    malformed(diagnostics, targetId, `${fieldPath}.value`, "Expected a JSON value", source);
  }
};

const validateAvailabilityItemAcquired = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, references, source, targetId }: ConditionValidationContext<object>,
): void => {
  reference(diagnostics, references, "item", value.itemId, targetId, `${fieldPath}.itemId`, source);
};

const validateAvailabilityHeartLevel = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, references, source, targetId }: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "level", targetId, fieldPath, source, diagnostics);
  if (requireString(value, "villagerId", targetId, fieldPath, source, diagnostics)) {
    reference(
      diagnostics,
      references,
      "villager",
      value.villagerId,
      targetId,
      `${fieldPath}.villagerId`,
      source,
    );
  }
};

const validateAvailabilityMineFloor = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "floor", targetId, fieldPath, source, diagnostics);
};

const validateAvailabilityRenownLevel = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "level", targetId, fieldPath, source, diagnostics);
};

const validateAvailabilityNot = (
  value: Record<string, unknown>,
  {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  }: ConditionValidationContext<object>,
): void => {
  validateAvailability(
    value.condition,
    targetId,
    `${fieldPath}.condition`,
    source,
    references,
    diagnostics,
    active,
  );
};

const validateAvailabilityPerkUnlocked = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, references, source, targetId }: ConditionValidationContext<object>,
): void => {
  if (requireString(value, "perkId", targetId, fieldPath, source, diagnostics)) {
    reference(
      diagnostics,
      references,
      "perk",
      value.perkId,
      targetId,
      `${fieldPath}.perkId`,
      source,
    );
  }
};

const validateAvailabilityQuest = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, references, source, targetId }: ConditionValidationContext<object>,
): void => {
  if (requireString(value, "questId", targetId, fieldPath, source, diagnostics)) {
    reference(
      diagnostics,
      references,
      "quest",
      value.questId,
      targetId,
      `${fieldPath}.questId`,
      source,
    );
  }
  if (value.state !== "available" && value.state !== "completed") {
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.state`,
      'Expected "available" or "completed"',
      source,
    );
  }
};

const validateAvailabilityReachedSeason = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object>,
): void => {
  if (
    requireString(value, "season", targetId, fieldPath, source, diagnostics) &&
    !SEASON_VALUES.has(value.season)
  ) {
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.season`,
      `Unknown season "${value.season}"`,
      source,
    );
  }
};

const validateAvailabilitySeason = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object>,
): void => {
  const seasons = requireStringArray(value, "seasons", targetId, fieldPath, source, diagnostics);
  for (const [index, season] of (seasons ?? []).entries()) {
    if (!SEASON_VALUES.has(season)) {
      malformed(
        diagnostics,
        targetId,
        `${fieldPath}.seasons[${index}]`,
        `Unknown season "${season}"`,
        source,
      );
    }
  }
};

const validateAvailabilitySkillLevel = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, references, source, targetId }: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "level", targetId, fieldPath, source, diagnostics);
  if (requireString(value, "skillId", targetId, fieldPath, source, diagnostics)) {
    reference(
      diagnostics,
      references,
      "skill",
      value.skillId,
      targetId,
      `${fieldPath}.skillId`,
      source,
    );
  }
};

const validateAvailabilityTime = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "end", targetId, fieldPath, source, diagnostics);
  requireNumber(value, "start", targetId, fieldPath, source, diagnostics);
};

const validateAvailabilityWeather = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object>,
): void => {
  const weathers = requireStringArray(value, "weathers", targetId, fieldPath, source, diagnostics);
  for (const [index, weather] of (weathers ?? []).entries()) {
    if (!WEATHER_VALUES.has(weather)) {
      malformed(
        diagnostics,
        targetId,
        `${fieldPath}.weathers[${index}]`,
        `Unknown weather "${weather}"`,
        source,
      );
    }
  }
};

const validateAvailabilityDefault = (
  _value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object>,
): void => {
  malformed(
    diagnostics,
    targetId,
    `${fieldPath}.type`,
    "Expected a known availability type",
    source,
  );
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
  {
    diagnostics,
    fieldPath,
    source,
    targetId,
  }: Pick<
    ConditionValidationContext<object | undefined>,
    "diagnostics" | "fieldPath" | "source" | "targetId"
  >,
): void => {
  const allowed = new Set(["type", ...allowedFields]);
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!allowed.has(key)) {
      malformed(
        diagnostics,
        targetId,
        `${fieldPath}.${key}`,
        `Unexpected field for ${type} ${label}`,
        source,
      );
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
  {
    active,
    diagnostics,
    fieldPath,
    source,
    targetId,
  }: Omit<ConditionValidationContext<object | undefined>, "references">,
): value is Record<string, unknown> => {
  if (!isRecord(value)) {
    malformed(
      diagnostics,
      targetId,
      fieldPath,
      kind === "availability"
        ? "Expected an availability object"
        : "Expected a visibility condition object",
      source,
    );
    return false;
  }
  if (active.has(value)) {
    malformed(diagnostics, targetId, fieldPath, `Expected an acyclic ${kind} tree`, source);
    return false;
  }
  return validateAvailabilityPropertyShape(value, targetId, fieldPath, source, diagnostics);
};

const validateAvailability = (
  value: unknown,
  targetId: string,
  fieldPath: string,
  source: object,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
  active: Set<object>,
): void => {
  if (
    !isValidConditionObject(value, "availability", {
      active,
      diagnostics,
      fieldPath,
      source,
      targetId,
    })
  ) {
    return;
  }
  const { type } = value;
  if (typeof type === "string" && hasKey(AVAILABILITY_FIELDS, type)) {
    validateConditionFields(
      value,
      { allowedFields: AVAILABILITY_FIELDS[type], label: "availability", type },
      { diagnostics, fieldPath, source, targetId },
    );
  }
  active.add(value);
  try {
    dispatchAvailability(type, value, {
      active,
      diagnostics,
      fieldPath,
      references,
      source,
      targetId,
    });
  } finally {
    active.delete(value);
  }
};

const validateConditionProperty = (
  [key, descriptor]: [string, PropertyDescriptor],
  {
    diagnostics,
    fieldPath,
    source,
    targetId,
  }: Pick<
    ConditionValidationContext<object | undefined>,
    "diagnostics" | "fieldPath" | "source" | "targetId"
  >,
): boolean => {
  if (descriptor.enumerable !== true) {
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.${key}`,
      "Expected an enumerable data property",
      source,
    );
    return false;
  }
  if (!("value" in descriptor)) {
    malformed(diagnostics, targetId, `${fieldPath}.${key}`, "Expected a data property", source);
    return false;
  }
  return true;
};

const validateAvailabilityPropertyShape = (
  value: Record<string, unknown>,
  targetId: string,
  fieldPath: string,
  source: object | undefined,
  diagnostics: AcquisitionSourceDiagnostic[],
): boolean => {
  let valid = true;
  if (Object.getOwnPropertySymbols(value).length > 0) {
    malformed(
      diagnostics,
      targetId,
      fieldPath,
      "Expected a condition object without symbol properties",
      source,
    );
    valid = false;
  }
  for (const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    valid =
      validateConditionProperty([key, descriptor], { diagnostics, fieldPath, source, targetId }) &&
      valid;
  }
  return valid;
};

const validateCommonSourceFields = (
  source: Record<string, unknown>,
  targetId: string,
  fieldPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if ("availability" in source) {
    validateAvailability(
      source.availability,
      targetId,
      `${fieldPath}.availability`,
      source,
      references,
      diagnostics,
      new Set(),
    );
  }
  if ("weight" in source && !isFiniteNumber(source.weight)) {
    malformed(diagnostics, targetId, `${fieldPath}.weight`, "Expected a finite number", source);
  }
  if ("cost" in source) {
    validateCost(source.cost, targetId, `${fieldPath}.cost`, source, diagnostics);
  }
  if ("visibility" in source) {
    validateVisibility(
      source.visibility,
      targetId,
      `${fieldPath}.visibility`,
      source,
      references,
      diagnostics,
      new Set(),
    );
  }
};

const validateCost = (
  value: unknown,
  targetId: string,
  fieldPath: string,
  source: object,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if (!isFiniteNumber(value)) {
    malformed(diagnostics, targetId, fieldPath, "Expected a finite number for cost", source);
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
    malformed(
      diagnostics,
      targetId,
      `${entityPath}.sources`,
      "Expected an array of acquisition sources",
      undefined,
    );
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
    validateSource(source, targetId, `${entityPath}.sources[${index}]`, references, diagnostics);
  }
};

const validateEntities = (
  collectionPath: string,
  entities: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
  options: EntityCollectionOptions = {},
): void => {
  const record = requireRecord(entities, collectionPath, collectionPath, diagnostics);
  if (!record) {
    return;
  }
  const validateTarget = (targetId: string, entity: unknown): void => {
    const entityPath = `${collectionPath}.${targetId}`;
    if (options.selfKind) {
      reference(diagnostics, references, options.selfKind, targetId, targetId, entityPath);
    }
    if (!isRecord(entity)) {
      malformed(diagnostics, targetId, entityPath, "Expected an entity object", undefined);
      return;
    }
    validateEntityVisibility(entity, targetId, entityPath, references, diagnostics);
    validateEntitySources(entity, { entityPath, options, targetId }, { diagnostics, references });
  };
  for (const [targetId, entity] of sortedEntries(record)) {
    validateTarget(targetId, entity);
  }
};

const validateReachedDay = (
  source: Record<string, unknown>,
  targetId: string,
  fieldPath: string,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if (isRecord(source.triggerDate)) {
    requireNumber(
      source.triggerDate,
      "day",
      targetId,
      `${fieldPath}.triggerDate`,
      source,
      diagnostics,
    );
    requireString(
      source.triggerDate,
      "season",
      targetId,
      `${fieldPath}.triggerDate`,
      source,
      diagnostics,
    );
    optionalNumber(
      source.triggerDate,
      "year",
      targetId,
      `${fieldPath}.triggerDate`,
      source,
      diagnostics,
    );
  } else {
    malformed(diagnostics, targetId, `${fieldPath}.triggerDate`, "Expected a reached date", source);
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

  const resolved = new Set<string>();
  const visiting = new Set<string>();
  const stack: string[] = [];
  for (const recipeId of [...graph.keys()].toSorted((left, right) => compareStrings(left, right))) {
    findRecipeCycle(recipeId, graph, visiting, resolved, stack, diagnostics);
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
      malformed(
        diagnostics,
        targetId,
        `${fieldPath}.${field}`,
        `Unexpected field for ${type} source`,
        source,
      );
    }
  }
};

const validateSource = (
  source: unknown,
  targetId: string,
  fieldPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if (!isRecord(source)) {
    malformed(diagnostics, targetId, fieldPath, "Expected an acquisition source object", undefined);
    return;
  }
  if (typeof source.type !== "string" || !hasKey(SOURCE_FIELDS, source.type)) {
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.type`,
      "Expected a known acquisition source type",
      source,
    );
    return;
  }

  validateSourceFields(source, source.type, { diagnostics, fieldPath, targetId });

  validateCommonSourceFields(source, targetId, fieldPath, references, diagnostics);
  validateVariantFields(source, targetId, fieldPath, references, diagnostics);
};

const validateTriggeredItem = (
  source: Record<string, unknown>,
  targetId: string,
  fieldPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if (requireString(source, "triggerItemId", targetId, fieldPath, source, diagnostics)) {
    reference(
      diagnostics,
      references,
      "item",
      source.triggerItemId,
      targetId,
      `${fieldPath}.triggerItemId`,
      source,
    );
  }
};

interface VariantValidationContext {
  diagnostics: AcquisitionSourceDiagnostic[];
  fieldPath: string;
  references: AcquisitionReferenceIndex;
  requiredNumbers: string[];
  requiredStrings: string[];
  stringReferences: [string, AcquisitionReferenceKind][];
  targetId: string;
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
  { diagnostics, fieldPath, references, targetId }: VariantValidationContext,
): void => {
  optionalReferenceArray(
    source,
    "locationIds",
    "location",
    targetId,
    fieldPath,
    references,
    diagnostics,
  );
};

const validateSourceArtifactReplicator = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["originalItemId", "item"]);
};

const validateSourceBaitFish = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, references, targetId }: VariantValidationContext,
): void => {
  requiredReferenceArray(
    source,
    "baitItemIds",
    "item",
    targetId,
    fieldPath,
    references,
    diagnostics,
  );
};

const validateSourceChickenStatue = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, targetId }: VariantValidationContext,
): void => {
  if ("cost" in source && "unlockCondition" in source) {
    malformed(
      diagnostics,
      targetId,
      fieldPath,
      "Chicken Statue sources must have either a cost or an unlock condition, not both",
      source,
    );
  } else if ("cost" in source) {
    requireNumber(source, "cost", targetId, fieldPath, source, diagnostics);
  } else if (source.unlockCondition !== "breed_all_chicken_tiers") {
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.unlockCondition`,
      'Expected unlockCondition "breed_all_chicken_tiers"',
      source,
    );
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
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.cutsceneId`,
      "Expected a reviewed cutscene id",
      source,
    );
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
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.activity`,
      "Expected a date inspiration drop activity",
      source,
    );
  } else if (source.activity === "mines_chest") {
    if ("locationId" in source) {
      malformed(
        diagnostics,
        targetId,
        `${fieldPath}.locationId`,
        "A Mines chest drop has no location",
        source,
      );
    }
  } else {
    stringReferences.push(["locationId", "location"]);
  }
};

const validateSourceDive = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, references, targetId }: VariantValidationContext,
): void => {
  optionalReferenceArray(
    source,
    "waterTypes",
    "waterType",
    targetId,
    fieldPath,
    references,
    diagnostics,
  );
};

const validateSourceDonateItem = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, references, targetId }: VariantValidationContext,
): void => {
  validateTriggeredItem(source, targetId, fieldPath, references, diagnostics);
};

const validateSourceEquipment = (
  _source: Record<string, unknown>,
  { stringReferences }: VariantValidationContext,
): void => {
  stringReferences.push(["itemId", "item"]);
};

const validateSourceFestival = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, references, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["festivalId", "festival"]);
  optionalReference(source, "storeId", "store", targetId, fieldPath, references, diagnostics);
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
  { diagnostics, fieldPath, references, targetId }: VariantValidationContext,
): void => {
  optionalReference(source, "biomeId", "biome", targetId, fieldPath, references, diagnostics);
};

const validateSourceMinesChest = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, references, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["biomeId", "biome"]);
  optionalReference(
    source,
    "lootGroup",
    "dungeonLootGroup",
    targetId,
    fieldPath,
    references,
    diagnostics,
  );
  optionalReference(source, "perkId", "perk", targetId, fieldPath, references, diagnostics);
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
    malformed(diagnostics, targetId, `${fieldPath}.activity`, 'Expected "crop_harvest"', source);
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
  { diagnostics, fieldPath, references, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["questId", "quest"]);
  optionalReference(
    source,
    "challengeRecipeId",
    "recipe",
    targetId,
    fieldPath,
    references,
    diagnostics,
  );
  optionalReference(
    source,
    "choiceId",
    "dialogueChoice",
    targetId,
    fieldPath,
    references,
    diagnostics,
  );
  optionalReference(
    source,
    "requestedItemId",
    "item",
    targetId,
    fieldPath,
    references,
    diagnostics,
  );
  optionalReference(source, "questType", "questType", targetId, fieldPath, references, diagnostics);
  if (source.trigger !== "completion" && source.trigger !== "dialogue_choice") {
    malformed(diagnostics, targetId, `${fieldPath}.trigger`, "Expected a quest trigger", source);
  }
};

const validateSourceReachDay = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, targetId }: VariantValidationContext,
): void => {
  validateReachedDay(source, targetId, fieldPath, diagnostics);
};

const validateSourceLetter = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, stringReferences, targetId }: VariantValidationContext,
): void => {
  stringReferences.push(["letterId", "letter"]);
  if (source.trigger !== "birthday" && source.trigger !== "condition") {
    malformed(diagnostics, targetId, `${fieldPath}.trigger`, "Expected a letter trigger", source);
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
    malformed(diagnostics, targetId, `${fieldPath}.upgradeId`, "Expected an upgrade id", source);
  }
};

const validateSourceHorseStatue = (
  source: Record<string, unknown>,
  { diagnostics, fieldPath, requiredNumbers, stringReferences, targetId }: VariantValidationContext,
): void => {
  requiredNumbers.push("cost");
  // The Mistmare names the quest that repairs the statue; its perks name the Mistmare instead.
  if ("questId" in source && "mountAppearanceId" in source) {
    malformed(
      diagnostics,
      targetId,
      fieldPath,
      "Horse Statue sources must name either a quest or a mount appearance, not both",
      source,
    );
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
  {
    diagnostics,
    fieldPath,
    references,
    requiredNumbers,
    requiredStrings,
    stringReferences,
    targetId,
  }: VariantValidationContext,
): void => {
  for (const [field, kind] of stringReferences) {
    if (requireString(source, field, targetId, fieldPath, source, diagnostics)) {
      reference(
        diagnostics,
        references,
        kind,
        source[field],
        targetId,
        `${fieldPath}.${field}`,
        source,
      );
    }
  }
  for (const field of requiredNumbers) {
    requireNumber(source, field, targetId, fieldPath, source, diagnostics);
  }
  for (const field of requiredStrings) {
    requireString(source, field, targetId, fieldPath, source, diagnostics);
  }
};

const validateVariantFields = (
  source: Record<string, unknown>,
  targetId: string,
  fieldPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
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
    diagnostics,
    fieldPath,
    references,
    requiredNumbers,
    requiredStrings,
    stringReferences,
    targetId,
  });
};

const requireRecord = (
  value: unknown,
  targetId: string,
  fieldPath: string,
  diagnostics: AcquisitionSourceDiagnostic[],
): Record<string, unknown> | undefined => {
  if (isRecord(value)) {
    return value;
  }
  malformed(diagnostics, targetId, fieldPath, "Expected an object", undefined);
  return undefined;
};

const sortedEntries = (record: Record<string, unknown>): [string, unknown][] =>
  Object.entries(record).toSorted(([left], [right]) => compareStrings(left, right));

/** Checks a required array of ID strings and resolves each one; non-strings are malformed. */
const validateIdArray = (
  value: unknown,
  kind: AcquisitionReferenceKind,
  targetId: string,
  fieldPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
  { nonEmpty }: { nonEmpty: boolean },
): void => {
  const entries = getDenseJsonArrayValues(value);
  if (!entries) {
    malformed(diagnostics, targetId, fieldPath, "Expected an array of IDs", undefined);
    return;
  }
  if (nonEmpty && entries.length === 0) {
    malformed(diagnostics, targetId, fieldPath, "Expected at least one ID", undefined);
  }
  for (const [index, id] of entries.entries()) {
    reference(diagnostics, references, kind, id, targetId, `${fieldPath}[${index}]`);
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
    validateVisibility(
      categoryRecord.visibility,
      categoryId,
      `${categoryPath}.visibility`,
      undefined,
      references,
      diagnostics,
      new Set(),
    );
  }
};

const getAlmanacEntries = (
  categoryRecord: Record<string, unknown>,
  { categoryId, categoryPath }: { categoryId: string; categoryPath: string },
  diagnostics: AcquisitionSourceDiagnostic[],
): undefined | unknown[] => {
  const entries = getDenseJsonArrayValues(categoryRecord.items);
  if (!entries) {
    malformed(
      diagnostics,
      categoryId,
      `${categoryPath}.items`,
      "Expected an array of almanac entries",
      undefined,
    );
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
  const entryRecord = requireRecord(entry, categoryId, entryPath, diagnostics);
  if (!entryRecord) {
    return;
  }
  validateIdArray(
    entryRecord.itemIds,
    "item",
    categoryId,
    `${entryPath}.itemIds`,
    references,
    diagnostics,
    { nonEmpty: true },
  );
  if ("recipeId" in entryRecord) {
    reference(
      diagnostics,
      references,
      "recipe",
      entryRecord.recipeId,
      categoryId,
      `${entryPath}.recipeId`,
    );
  }
};

const validateAlmanac = (
  almanac: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const categories = requireRecord(almanac, "almanac", "almanac", diagnostics);
  if (!categories) {
    return;
  }
  const validateCategory = (categoryId: string, category: unknown): void => {
    const categoryPath = `almanac.${categoryId}`;
    const categoryRecord = requireRecord(category, categoryId, categoryPath, diagnostics);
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
  const record = requireRecord(animals, "animals", "animals", diagnostics);
  if (!record) {
    return;
  }
  const validateAnimal = (animalId: string, animal: unknown): void => {
    const animalPath = `animals.${animalId}`;
    reference(diagnostics, references, "animal", animalId, animalId, animalPath);
    const animalRecord = requireRecord(animal, animalId, animalPath, diagnostics);
    if (!animalRecord) {
      return;
    }
    validateEntityVisibility(animalRecord, animalId, animalPath, references, diagnostics);
    validateEntities(`${animalPath}.cosmetics`, animalRecord.cosmetics, references, diagnostics);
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
  const record = requireRecord(
    categoryVisibility,
    "categoryVisibility",
    "categoryVisibility",
    diagnostics,
  );
  if (!record) {
    return;
  }
  for (const [category, visibility] of sortedEntries(record)) {
    validateVisibility(
      visibility,
      category,
      `categoryVisibility.${category}`,
      undefined,
      references,
      diagnostics,
      new Set(),
    );
  }
};

const validateEntityVisibility = (
  entity: Record<string, unknown>,
  targetId: string,
  entityPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  if (!("visibility" in entity)) {
    return;
  }
  validateVisibility(
    entity.visibility,
    targetId,
    `${entityPath}.visibility`,
    undefined,
    references,
    diagnostics,
    new Set(),
  );
};

const validateMuseum = (
  museum: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const wings = requireRecord(museum, "museum", "museum", diagnostics);
  if (!wings) {
    return;
  }
  const validateWing = (wingId: string, wing: unknown): void => {
    const wingRecord = requireRecord(wing, wingId, `museum.${wingId}`, diagnostics);
    if (!wingRecord) {
      return;
    }
    const sets = requireRecord(wingRecord.sets, wingId, `museum.${wingId}.sets`, diagnostics);
    if (!sets) {
      return;
    }
    const validateSet = (setId: string, set: unknown): void => {
      const setPath = `museum.${wingId}.sets.${setId}`;
      const setRecord = requireRecord(set, setId, setPath, diagnostics);
      if (!setRecord) {
        return;
      }
      validateIdArray(setRecord.items, "item", setId, `${setPath}.items`, references, diagnostics, {
        nonEmpty: true,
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
  const record = requireRecord(mount, "mount", "mount", diagnostics);
  if (!record) {
    return;
  }
  validateEntities("mount.appearances", record.appearances, references, diagnostics);
  validateEntities("mount.perks", record.perks, references, diagnostics);
};

const validatePets = (
  pets: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const record = requireRecord(pets, "pets", "pets", diagnostics);
  if (!record) {
    return;
  }
  validateEntities("pets.cosmetics", record.cosmetics, references, diagnostics);
  validateEntities("pets.skins", record.skins, references, diagnostics);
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
    malformed(diagnostics, questId, fieldPath, "Expected an array of changes", undefined);
    return;
  }
  const validateChange = (index: number, change: unknown): void => {
    const changePath = `${fieldPath}[${index}]`;
    const changeRecord = requireRecord(change, questId, changePath, diagnostics);
    if (!changeRecord) {
      return;
    }
    requireNumber(changeRecord, "level", questId, changePath, undefined, diagnostics);
    reference(
      diagnostics,
      references,
      "villager",
      changeRecord.villagerId,
      questId,
      `${changePath}.villagerId`,
    );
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
      malformed(diagnostics, questId, fieldPath, "Expected a value", undefined);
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
      requireNumber(quest, rule.field, questId, questPath, undefined, diagnostics);
      return;
    }
    case "reference": {
      reference(diagnostics, references, rule.kind, value, questId, fieldPath);
    }
  }
};

const validateQuestFields = (
  quest: Record<string, unknown>,
  rules: readonly QuestFieldRule[],
  questId: string,
  questPath: string,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const validateField = (rule: QuestFieldRule): void => {
    const fieldPath = `${questPath}.${rule.field}`;
    if (!hasQuestField(quest, rule, { diagnostics, fieldPath, questId })) {
      return;
    }
    const value = quest[rule.field];
    validateRuleValue(
      quest,
      { rule, value },
      { diagnostics, fieldPath, questId, questPath, references },
    );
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
  const groups = requireRecord(quests, "quests", "quests", diagnostics);
  if (!groups) {
    return;
  }
  const validateGroup = (questType: string, group: unknown): void => {
    const groupPath = `quests.${questType}`;
    if (!hasKey(QUEST_FIELDS, questType)) {
      malformed(diagnostics, questType, groupPath, "Expected a known quest type", undefined);
      return;
    }
    validateEntities(groupPath, group, references, diagnostics, { selfKind: "quest" });
    const questRecords = isRecord(group) ? group : {};
    const validateQuest = (questId: string, quest: unknown): void => {
      if (!isRecord(quest)) {
        return;
      }
      if (quest.startCondition !== undefined) {
        validateAvailability(
          quest.startCondition,
          questId,
          `${groupPath}.${questId}.startCondition`,
          quest,
          references,
          diagnostics,
          new Set(),
        );
      }
      validateQuestFields(
        quest,
        QUEST_FIELDS[questType],
        questId,
        `${groupPath}.${questId}`,
        references,
        diagnostics,
      );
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
  const record = requireRecord(mines, "mines", "mines", diagnostics);
  if (!record) {
    return;
  }
  validateEntities("mines.spells", record.spells, references, diagnostics);
};

const visibilityReference = (
  value: Record<string, unknown>,
  { field, kind }: { field: string; kind: AcquisitionReferenceKind },
  {
    targetId,
    fieldPath,
    source,
    references,
    diagnostics,
  }: ConditionValidationContext<object | undefined>,
): void => {
  if (requireString(value, field, targetId, fieldPath, source, diagnostics)) {
    reference(
      diagnostics,
      references,
      kind,
      value[field],
      targetId,
      `${fieldPath}.${field}`,
      source,
    );
  }
};

const validateVisibilityAnd = (
  value: Record<string, unknown>,
  {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  }: ConditionValidationContext<object | undefined>,
): void => {
  const conditions = getDenseJsonArrayValues(value.conditions);
  if (!conditions || conditions.length === 0) {
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.conditions`,
      "Expected a non-empty array of visibility conditions",
      source,
    );
    return;
  }
  for (const [index, condition] of conditions.entries()) {
    validateVisibility(
      condition,
      targetId,
      `${fieldPath}.conditions[${index}]`,
      source,
      references,
      diagnostics,
      active,
    );
  }
};

const validateVisibilityHeartLevel = (
  value: Record<string, unknown>,
  {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  }: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "level", targetId, fieldPath, source, diagnostics);
  visibilityReference(
    value,
    { field: "villagerId", kind: "villager" },
    { active, diagnostics, fieldPath, references, source, targetId },
  );
};

const validateVisibilityMarried = (
  value: Record<string, unknown>,
  {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  }: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(
    value,
    { field: "villagerId", kind: "villager" },
    { active, diagnostics, fieldPath, references, source, targetId },
  );
};

const validateVisibilityMineFloor = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "floor", targetId, fieldPath, source, diagnostics);
};

const validateVisibilityPerkUnlocked = (
  value: Record<string, unknown>,
  {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  }: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(
    value,
    { field: "perkId", kind: "perk" },
    { active, diagnostics, fieldPath, references, source, targetId },
  );
};

const validateVisibilityQuestAvailable = (
  value: Record<string, unknown>,
  {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  }: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(
    value,
    { field: "questId", kind: "quest" },
    { active, diagnostics, fieldPath, references, source, targetId },
  );
};

const validateVisibilityStation = (
  value: Record<string, unknown>,
  {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  }: ConditionValidationContext<object | undefined>,
): void => {
  visibilityReference(
    value,
    { field: "stationId", kind: "station" },
    { active, diagnostics, fieldPath, references, source, targetId },
  );
};

const validateVisibilityReachedSeason = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object | undefined>,
): void => {
  if (
    requireString(value, "season", targetId, fieldPath, source, diagnostics) &&
    !SEASON_VALUES.has(value.season)
  ) {
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.season`,
      `Unknown season "${value.season}"`,
      source,
    );
  }
};

const validateVisibilityRenownLevel = (
  value: Record<string, unknown>,
  { diagnostics, fieldPath, source, targetId }: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "level", targetId, fieldPath, source, diagnostics);
};

const validateVisibilitySkillLevel = (
  value: Record<string, unknown>,
  {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  }: ConditionValidationContext<object | undefined>,
): void => {
  requireNumber(value, "level", targetId, fieldPath, source, diagnostics);
  visibilityReference(
    value,
    { field: "skillId", kind: "skill" },
    { active, diagnostics, fieldPath, references, source, targetId },
  );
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
  targetId: string,
  fieldPath: string,
  source: object | undefined,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
  active: Set<object>,
): void => {
  if (
    !isValidConditionObject(value, "visibility", {
      active,
      diagnostics,
      fieldPath,
      source,
      targetId,
    })
  ) {
    return;
  }
  const { type } = value;
  if (typeof type !== "string" || !hasKey(VISIBILITY_FIELDS, type)) {
    malformed(
      diagnostics,
      targetId,
      `${fieldPath}.type`,
      "Expected a known visibility type",
      source,
    );
    return;
  }
  validateConditionFields(
    value,
    { allowedFields: VISIBILITY_FIELDS[type], label: "visibility", type },
    { diagnostics, fieldPath, source, targetId },
  );
  runVisibilityValidator(type, value, {
    active,
    diagnostics,
    fieldPath,
    references,
    source,
    targetId,
  });
};

/** Validates the `visibility` of entities that carry no acquisition sources. */
const validateVisibilityOnly = (
  collectionPath: string,
  entities: unknown,
  references: AcquisitionReferenceIndex,
  diagnostics: AcquisitionSourceDiagnostic[],
): void => {
  const record = requireRecord(entities, collectionPath, collectionPath, diagnostics);
  if (!record) {
    return;
  }
  for (const [entityId, entity] of sortedEntries(record)) {
    const entityPath = `${collectionPath}.${entityId}`;
    const entityRecord = requireRecord(entity, entityId, entityPath, diagnostics);
    if (entityRecord) {
      validateEntityVisibility(entityRecord, entityId, entityPath, references, diagnostics);
    }
  }
};

export { AcquisitionSourceValidationError, validateAcquisitionSources };
export type {
  AcquisitionSourceAssembly,
  AcquisitionSourceDiagnostic,
  AcquisitionSourceDiagnosticKind,
};
