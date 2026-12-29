import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import { SEASONS, WEATHERS } from "#lib/types/tracker-data.js";
import type {
  AvailabilityCondition,
  JsonValue,
  PerkId,
  QuestId,
  Season,
  SkillId,
  VillagerId,
  Weather,
} from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { isNonEmptyArray } from "#lib/utils/record.js";
import type { NonEmptyArray } from "#lib/utils/record.js";

import type { SourceFieldLocation } from "../data-shapes.js";
import { ALWAYS_VISIBLE, simplifyCondition } from "../enrich/visibility-condition.js";
import type { CutsceneQuestMap } from "../extract/cutscene-quest-map.js";
import { CUTSCENE_QUESTS } from "../overrides/game-facts.js";
import type { RequirementContext, RequirementExpression } from "../parse/requirements.js";

const ALL_SEASONS = new Set<Season>(SEASONS);
const ALL_WEATHERS = new Set<Weather>(WEATHERS);

const NON_SPOILER_PREDICATES = new Set([
  "acquired_item",
  "has_upper_floor",
  "is_day_type",
  "is_season",
  "reached_date",
]);

export interface RequirementProjection {
  availability: AvailabilityCondition;
  spoilerVisibility: VisibilityCondition;
}

/** One native-tree traversal, with independent acquisition & spoiler policies at each leaf. */
export const projectRequirements = (
  expression: RequirementExpression,
  context: RequirementContext,
  sourceLocation: SourceFieldLocation,
): RequirementProjection => {
  if ("all" in expression || "any" in expression) {
    const all = "all" in expression;
    const children = ("all" in expression ? expression.all : expression.any).map((child) =>
      projectRequirements(child, context, sourceLocation),
    );
    const availabilityConditions = children.map((child) => child.availability);
    let availability: AvailabilityCondition = all
      ? { type: "always" }
      : { condition: { type: "always" }, type: "not" };
    if (isNonEmptyArray(availabilityConditions)) {
      availability = simplifyAvailabilityCondition({
        conditions: availabilityConditions,
        type: all ? "all" : "any",
      }) ?? { type: "always" };
    }
    return {
      availability,
      spoilerVisibility: simplifyCondition({
        conditions: children.map((child) => child.spoilerVisibility) as [
          VisibilityCondition,
          ...VisibilityCondition[],
        ],
        type: all ? "and" : "or",
      }),
    };
  }
  if ("not" in expression) {
    const child = projectRequirements(expression.not, context, sourceLocation);
    return {
      availability: simplifyAvailabilityCondition({
        condition: child.availability,
        type: "not",
      }) ?? { type: "always" },
      spoilerVisibility: ALWAYS_VISIBLE,
    };
  }
  return {
    availability: projectPredicate(expression.predicate, expression.value, context, sourceLocation),
    spoilerVisibility: projectSpoilerPredicate(expression, context.cutsceneMap),
  };
};

export const projectRequirementExpressionToAvailability = (
  expression: RequirementExpression,
  context: RequirementContext,
  sourceLocation: SourceFieldLocation,
): AvailabilityCondition => projectRequirements(expression, context, sourceLocation).availability;

export const resolveToVisibility = (
  expression: RequirementExpression,
  cutsceneMap: CutsceneQuestMap,
): VisibilityCondition =>
  projectRequirements(
    expression,
    { cutsceneMap, namedRequirements: {}, primitivePredicates: new Set() },
    { fieldPath: "requirements", sourcePath: "native requirements" },
  ).spoilerVisibility;

const projectSpoilerPredicate = (
  expression: Extract<RequirementExpression, { predicate: string }>,
  cutsceneMap: CutsceneQuestMap,
): VisibilityCondition => {
  // Predicate leaf
  const { predicate, value } = expression;

  if (NON_SPOILER_PREDICATES.has(predicate)) {
    return ALWAYS_VISIBLE;
  }

  if (predicate === "seen_cutscene" && typeof value === "string") {
    const entry = cutsceneMap[value];
    if (!entry) {
      return ALWAYS_VISIBLE;
    }
    return entry.phase === "completed"
      ? { questId: entry.questId, type: "questCompleted" }
      : { questId: entry.questId, type: "questAvailable" };
  }

  if (predicate === "completed_quest" && typeof value === "string") {
    return { questId: value as QuestId, type: "questCompleted" };
  }

  if (predicate === "met_villager") {
    if (typeof value === "string") {
      return { type: "villagerKnown", villagerId: value as VillagerId };
    }
    if (Array.isArray(value)) {
      const conditions = value.map((villager) => ({
        type: "villagerKnown" as const,
        villagerId: villager as VillagerId,
      }));
      return simplifyCondition({
        conditions: conditions as [VisibilityCondition, ...VisibilityCondition[]],
        type: "and",
      });
    }
    return ALWAYS_VISIBLE;
  }

  if (predicate === "reached_skill_level" && typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, number>);
    if (entries.length === 1) {
      const [[skillId, level]] = entries;
      return { level, skillId: skillId as SkillId, type: "skillLevel" };
    }
    const conditions = entries.map(([skillId, level]) => ({
      level,
      skillId: skillId as SkillId,
      type: "skillLevel" as const,
    }));
    return simplifyCondition({
      conditions: conditions as [VisibilityCondition, ...VisibilityCondition[]],
      type: "and",
    });
  }

  if (predicate === "reached_mines_level" && typeof value === "number") {
    return { floor: value, type: "mineFloor" };
  }

  if (predicate === "reached_heart_level" && typeof value === "object" && value !== null) {
    const entries = Object.entries(value as Record<string, number>);
    if (entries.length === 1) {
      const [[villagerId, level]] = entries;
      return { level, type: "heartLevel", villagerId: villagerId as VillagerId };
    }
    const conditions = entries.map(([villagerId, level]) => ({
      level,
      type: "heartLevel" as const,
      villagerId: villagerId as VillagerId,
    }));
    return simplifyCondition({
      conditions: conditions as [VisibilityCondition, ...VisibilityCondition[]],
      type: "and",
    });
  }

  // Unknown predicates — project to always (forward compatibility)
  return ALWAYS_VISIBLE;
};

const closedStringValues = <T extends string>(
  value: unknown,
  allowed: ReadonlySet<T>,
): NonEmptyArray<T> | undefined => {
  const values = stringValues(value);
  if (
    !values ||
    values.length === 0 ||
    new Set(values).size !== values.length ||
    values.some((entry) => !allowed.has(entry as T))
  ) {
    return undefined;
  }
  return values as NonEmptyArray<T>;
};

const invalidJsonValue = (fieldPath: string, sourcePath: string, received: string): Error =>
  new Error(`Invalid JSON value at ${fieldPath} in ${sourcePath}: ${received}`);

const isArrayIndex = (key: string, length: number): boolean => {
  const index = Number(key);
  return Number.isInteger(index) && index >= 0 && index < length && String(index) === key;
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

const isRecord = (value: unknown): value is Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === null || prototype === Object.prototype;
};

const numberPair = (value: unknown): [number, number] | undefined => {
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    !isFiniteNumber(value[0]) ||
    !isFiniteNumber(value[1])
  ) {
    return undefined;
  }
  return [value[0], value[1]];
};

const projectLevelRecord = (
  value: unknown,
  type: "heart" | "skill",
): AvailabilityCondition | undefined => {
  if (!isRecord(value)) {
    return undefined;
  }

  const entries = Object.entries(value);
  if (entries.length === 0 || entries.some(([, level]) => !isFiniteNumber(level))) {
    return undefined;
  }

  const conditions = entries.map(([id, level]) =>
    type === "heart"
      ? { level: level as number, type: "heartLevel" as const, villagerId: id as VillagerId }
      : { level: level as number, skillId: id as SkillId, type: "skillLevel" as const },
  );
  if (!isNonEmptyArray(conditions)) {
    return undefined;
  }
  return simplifyAvailabilityCondition({ conditions, type: "all" });
};

const projectPredicate = (
  predicate: string,
  value: unknown,
  context: RequirementContext,
  sourceLocation: SourceFieldLocation,
): AvailabilityCondition => {
  const jsonValue = toJsonValue(
    value,
    sourceFieldPath(sourceLocation, predicate),
    sourceLocation.sourcePath,
    new Set(),
  );

  switch (predicate) {
    case "completed_quest": {
      if (typeof jsonValue === "string") {
        return { questId: jsonValue as QuestId, state: "completed", type: "quest" };
      }
      break;
    }
    case "has_perk": {
      if (typeof jsonValue === "string") {
        return { perkId: jsonValue as PerkId, type: "perkUnlocked" };
      }
      break;
    }
    case "has_upper_floor": {
      if (jsonValue === true) {
        return { type: "hasUpperFloor" };
      }
      break;
    }
    case "in_time_range": {
      const range = numberPair(jsonValue);
      if (range) {
        return { end: range[1], start: range[0], type: "time" };
      }
      break;
    }
    case "is_dating_someone": {
      if (jsonValue === true) {
        return { type: "isDating" };
      }
      break;
    }
    case "is_season": {
      const seasons = closedStringValues(jsonValue, ALL_SEASONS);
      if (seasons) {
        if (
          ALL_SEASONS.size === seasons.length &&
          seasons.every((season) => ALL_SEASONS.has(season))
        ) {
          return { type: "always" };
        }
        return { seasons, type: "season" };
      }
      break;
    }
    case "is_weather": {
      const weathers = closedStringValues(jsonValue, ALL_WEATHERS);
      if (weathers) {
        return { type: "weather", weathers };
      }
      break;
    }
    case "reached_date": {
      if (typeof jsonValue === "string" && ALL_SEASONS.has(jsonValue as Season)) {
        return { season: jsonValue as Season, type: "reachedSeason" };
      }
      // The UI cannot evaluate calendar days yet; preserve the native predicate as an unknown
      // gate so a day-level restriction is never represented as unconditional stock.
      return { predicate, type: "gamePredicate", value: jsonValue };
    }

    case "reached_heart_level": {
      const condition = projectLevelRecord(jsonValue, "heart");
      if (condition) {
        return condition;
      }
      break;
    }
    case "reached_mines_level": {
      if (typeof jsonValue === "number" && Number.isFinite(jsonValue)) {
        return { floor: jsonValue, type: "mineFloor" };
      }
      break;
    }
    case "reached_skill_level": {
      const condition = projectLevelRecord(jsonValue, "skill");
      if (condition) {
        return condition;
      }
      break;
    }
    case "seen_cutscene": {
      if (typeof jsonValue === "string") {
        if (jsonValue === "elsie_dating_tutorial") {
          return { type: "isDating" };
        }
        const cutscene = context.cutsceneMap[jsonValue] ?? CUTSCENE_QUESTS[jsonValue];
        if (cutscene) {
          return { questId: cutscene.questId, state: cutscene.phase, type: "quest" };
        }
      }
      break;
    }
    case "unlocked_animal": {
      if (typeof jsonValue === "string") {
        return { questId: "repair_haydens_barn" as QuestId, state: "completed", type: "quest" };
      }
      break;
    }
  }

  return {
    predicate,
    type: "gamePredicate",
    value: jsonValue,
  };
};

const sourceFieldPath = (sourceLocation: SourceFieldLocation, predicate: string): string => {
  const prefix = sourceLocation.entityId ? `${sourceLocation.entityId}.` : "";
  return `${prefix}${sourceLocation.fieldPath}.${predicate}`;
};

const stringValues = (value: unknown): string[] | undefined => {
  if (typeof value === "string") {
    return [value];
  }
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    return undefined;
  }
  return value;
};

const toJsonValue = (
  value: unknown,
  fieldPath: string,
  sourcePath: string,
  activeObjects: Set<object>,
): JsonValue => {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return value;
  }
  if (typeof value === "number") {
    if (Number.isFinite(value)) {
      return value;
    }
    throw invalidJsonValue(fieldPath, sourcePath, "non-finite number");
  }
  if (typeof value !== "object") {
    throw invalidJsonValue(fieldPath, sourcePath, typeof value);
  }
  if (activeObjects.has(value)) {
    throw invalidJsonValue(fieldPath, sourcePath, "cyclic value");
  }

  activeObjects.add(value);
  try {
    if (Array.isArray(value)) {
      validateJsonArray(value, fieldPath, sourcePath);
      return value.map((entry, index) =>
        toJsonValue(entry, `${fieldPath}[${index}]`, sourcePath, activeObjects),
      );
    }
    if (!isRecord(value)) {
      throw invalidJsonValue(fieldPath, sourcePath, "non-record object");
    }
    validateJsonRecord(value, fieldPath, sourcePath);

    const result: Record<string, JsonValue> = {};
    for (const [key, entry] of Object.entries(value)) {
      result[key] = toJsonValue(entry, `${fieldPath}.${key}`, sourcePath, activeObjects);
    }
    return result;
  } finally {
    activeObjects.delete(value);
  }
};

const validateJsonArray = (value: unknown[], fieldPath: string, sourcePath: string): void => {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw invalidJsonValue(fieldPath, sourcePath, "symbol property");
  }
  for (let index = 0; index < value.length; index++) {
    if (!Object.hasOwn(value, index)) {
      throw invalidJsonValue(`${fieldPath}[${index}]`, sourcePath, "sparse array");
    }
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (key !== "length" && !isArrayIndex(key, value.length)) {
      throw invalidJsonValue(fieldPath, sourcePath, "extra array property");
    }
  }
};

const validateJsonRecord = (
  value: Record<string, unknown>,
  fieldPath: string,
  sourcePath: string,
): void => {
  if (Object.getOwnPropertySymbols(value).length > 0) {
    throw invalidJsonValue(fieldPath, sourcePath, "symbol property");
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (!Object.prototype.propertyIsEnumerable.call(value, key)) {
      throw invalidJsonValue(`${fieldPath}.${key}`, sourcePath, "non-enumerable property");
    }
  }
};
