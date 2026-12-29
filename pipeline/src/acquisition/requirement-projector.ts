import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import { SEASONS, WEATHERS } from "#lib/types/tracker-data.js";
import type { AvailabilityCondition, JsonValue, Season, Weather } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { hasText } from "#lib/utils/has-text.js";
import { isNonEmptyArray, lookup } from "#lib/utils/record.js";
import type { NonEmptyArray } from "#lib/utils/record.js";
import { hasMember } from "#lib/utils/set.js";

import { expectNumber, expectRecord } from "../data-shapes.js";
import type { SourceFieldLocation } from "../data-shapes.js";
import { ALWAYS_VISIBLE, visibilityOf } from "../enrich/visibility-condition.js";
import type { CutsceneQuestMap } from "../extract/cutscene-quest-map.js";
import { toPerkId, toQuestId, toSkillId, toVillagerId } from "../ids.js";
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

interface RequirementProjection {
  availability: AvailabilityCondition;
  spoilerVisibility: VisibilityCondition;
}

/** One native-tree traversal, with independent acquisition & spoiler policies at each leaf. */
const projectRequirements = (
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
      spoilerVisibility: visibilityOf(
        all ? "and" : "or",
        children.map((child) => child.spoilerVisibility),
      ),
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
    spoilerVisibility: projectSpoilerPredicate(expression, context.cutsceneMap, sourceLocation),
  };
};

const projectRequirementExpressionToAvailability = (
  expression: RequirementExpression,
  context: RequirementContext,
  sourceLocation: SourceFieldLocation,
): AvailabilityCondition => projectRequirements(expression, context, sourceLocation).availability;

const resolveToVisibility = (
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
  sourceLocation: SourceFieldLocation,
): VisibilityCondition => {
  // Predicate leaf
  const { predicate, value } = expression;

  if (NON_SPOILER_PREDICATES.has(predicate)) {
    return ALWAYS_VISIBLE;
  }

  if (predicate === "seen_cutscene" && typeof value === "string") {
    const entry = lookup(cutsceneMap, value);
    if (!entry) {
      return ALWAYS_VISIBLE;
    }
    return entry.phase === "completed"
      ? { questId: entry.questId, type: "questCompleted" }
      : { questId: entry.questId, type: "questAvailable" };
  }

  if (predicate === "completed_quest" && typeof value === "string") {
    return { questId: toQuestId(value), type: "questCompleted" };
  }

  if (predicate === "met_villager") {
    if (typeof value === "string") {
      return { type: "villagerKnown", villagerId: toVillagerId(value) };
    }
    if (Array.isArray(value)) {
      const conditions = value.map((villager) => ({
        type: "villagerKnown" as const,
        villagerId: toVillagerId(villager),
      }));
      return visibilityOf("and", conditions);
    }
    return ALWAYS_VISIBLE;
  }

  if (predicate === "reached_skill_level" && value !== null && value !== undefined) {
    const entries = levelEntries(value, predicate, sourceLocation);
    if (entries.length === 1) {
      const [[skillId, level]] = entries;
      return { level, skillId: toSkillId(skillId), type: "skillLevel" };
    }
    const conditions = entries.map(([skillId, level]) => ({
      level,
      skillId: toSkillId(skillId),
      type: "skillLevel" as const,
    }));
    return visibilityOf("and", conditions);
  }

  if (predicate === "reached_mines_level" && typeof value === "number") {
    return { floor: value, type: "mineFloor" };
  }

  if (predicate === "reached_heart_level" && value !== null && value !== undefined) {
    const entries = levelEntries(value, predicate, sourceLocation);
    if (entries.length === 1) {
      const [[villagerId, level]] = entries;
      return { level, type: "heartLevel", villagerId: toVillagerId(villagerId) };
    }
    const conditions = entries.map(([villagerId, level]) => ({
      level,
      type: "heartLevel" as const,
      villagerId: toVillagerId(villagerId),
    }));
    return visibilityOf("and", conditions);
  }

  // Unknown predicates — project to always (forward compatibility)
  return ALWAYS_VISIBLE;
};

/**
 * Each skill or villager with the level it needs. Anything but a table of numbers throws, because
 * ignoring it would show the player a spoiler.
 */
const levelEntries = (
  value: unknown,
  predicate: string,
  sourceLocation: SourceFieldLocation,
): [string, number][] => {
  const fieldPath = `${sourceLocation.fieldPath}.${predicate}`;
  const levels = expectRecord(value, { ...sourceLocation, fieldPath });
  return Object.entries(levels).map(([id, level]) => [
    id,
    expectNumber(level, { ...sourceLocation, fieldPath: `${fieldPath}.${id}` }),
  ]);
};

const closedStringValues = <Value extends string>(
  value: unknown,
  allowed: ReadonlySet<Value>,
): NonEmptyArray<Value> | undefined => {
  const values = stringValues(value);
  const known = values?.filter((entry) => hasMember(allowed, entry));
  if (
    !known ||
    !isNonEmptyArray(known) ||
    known.length !== values?.length ||
    new Set(known).size !== known.length
  ) {
    return undefined;
  }
  return known;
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

  const conditions: AvailabilityCondition[] = [];
  for (const [id, level] of Object.entries(value)) {
    if (!isFiniteNumber(level)) {
      return undefined;
    }
    conditions.push(
      type === "heart"
        ? { level, type: "heartLevel", villagerId: toVillagerId(id) }
        : { level, skillId: toSkillId(id), type: "skillLevel" },
    );
  }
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
        return { questId: toQuestId(jsonValue), state: "completed", type: "quest" };
      }
      break;
    }
    case "has_perk": {
      if (typeof jsonValue === "string") {
        return { perkId: toPerkId(jsonValue), type: "perkUnlocked" };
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
      if (typeof jsonValue === "string" && hasMember(ALL_SEASONS, jsonValue)) {
        return { season: jsonValue, type: "reachedSeason" };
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
        const cutscene =
          lookup(context.cutsceneMap, jsonValue) ?? lookup(CUTSCENE_QUESTS, jsonValue);
        if (cutscene) {
          return { questId: cutscene.questId, state: cutscene.phase, type: "quest" };
        }
      }
      break;
    }
    case "unlocked_animal": {
      if (typeof jsonValue === "string") {
        return { questId: toQuestId("repair_haydens_barn"), state: "completed", type: "quest" };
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
  const prefix = hasText(sourceLocation.entityId) ? `${sourceLocation.entityId}.` : "";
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

export { projectRequirementExpressionToAvailability, projectRequirements, resolveToVisibility };
export type { RequirementProjection };
