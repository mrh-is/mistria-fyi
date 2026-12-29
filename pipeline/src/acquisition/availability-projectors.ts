import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import type { AvailabilityCondition, JsonValue, Season, Weather } from "#lib/types/tracker-data.js";
import { SEASONS, WEATHERS } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { NonEmptyArray } from "#lib/utils/record.js";
import { isNonEmptyArray, lookup } from "#lib/utils/record.js";
import { hasMember } from "#lib/utils/set.js";

import type { SourceFieldLocation } from "../data-shapes.js";
import { toPerkId, toQuestId, toSkillId, toVillagerId } from "../ids.js";
import { CUTSCENE_QUESTS } from "../overrides/game-facts.js";
import type { RequirementContext, RequirementExpression } from "../parse/requirements.js";
import { isPlainRecord, toJsonValue } from "./requirement-json.js";

const ALL_SEASONS = new Set<Season>(SEASONS);

const ALL_WEATHERS = new Set<Weather>(WEATHERS);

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

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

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
  if (!isPlainRecord(value)) {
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

const AVAILABILITY_PROJECTORS = new Map<
  string,
  (value: JsonValue, context: RequirementContext) => AvailabilityCondition | undefined
>([
  [
    "completed_quest",
    (jsonValue): AvailabilityCondition | undefined => {
      if (typeof jsonValue === "string") {
        return { questId: toQuestId(jsonValue), state: "completed", type: "quest" };
      }
      return undefined;
    },
  ],
  [
    "has_perk",
    (jsonValue): AvailabilityCondition | undefined => {
      if (typeof jsonValue === "string") {
        return { perkId: toPerkId(jsonValue), type: "perkUnlocked" };
      }
      return undefined;
    },
  ],
  [
    "has_upper_floor",
    (jsonValue): AvailabilityCondition | undefined => {
      if (jsonValue === true) {
        return { type: "hasUpperFloor" };
      }
      return undefined;
    },
  ],
  [
    "in_time_range",
    (jsonValue): AvailabilityCondition | undefined => {
      const range = numberPair(jsonValue);
      if (range) {
        return { end: range[1], start: range[0], type: "time" };
      }
      return undefined;
    },
  ],
  [
    "is_dating_someone",
    (jsonValue): AvailabilityCondition | undefined => {
      if (jsonValue === true) {
        return { type: "isDating" };
      }
      return undefined;
    },
  ],
  [
    "is_season",
    (jsonValue): AvailabilityCondition | undefined => {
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
      return undefined;
    },
  ],
  [
    "is_weather",
    (jsonValue): AvailabilityCondition | undefined => {
      const weathers = closedStringValues(jsonValue, ALL_WEATHERS);
      if (weathers) {
        return { type: "weather", weathers };
      }
      return undefined;
    },
  ],
  [
    "reached_date",
    (jsonValue): AvailabilityCondition | undefined => {
      if (typeof jsonValue === "string" && hasMember(ALL_SEASONS, jsonValue)) {
        return { season: jsonValue, type: "reachedSeason" };
      }
      // The UI cannot evaluate calendar days yet; preserve the native predicate as an unknown
      // gate so a day-level restriction is never represented as unconditional stock.
      return { predicate: "reached_date", type: "gamePredicate", value: jsonValue };
    },
  ],
  [
    "reached_heart_level",
    (jsonValue): AvailabilityCondition | undefined => {
      const condition = projectLevelRecord(jsonValue, "heart");
      if (condition) {
        return condition;
      }
      return undefined;
    },
  ],
  [
    "reached_mines_level",
    (jsonValue): AvailabilityCondition | undefined => {
      if (typeof jsonValue === "number" && Number.isFinite(jsonValue)) {
        return { floor: jsonValue, type: "mineFloor" };
      }
      return undefined;
    },
  ],
  [
    "reached_skill_level",
    (jsonValue): AvailabilityCondition | undefined => {
      const condition = projectLevelRecord(jsonValue, "skill");
      if (condition) {
        return condition;
      }
      return undefined;
    },
  ],
  [
    "seen_cutscene",
    (jsonValue, context): AvailabilityCondition | undefined => {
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
      return undefined;
    },
  ],
  [
    "unlocked_animal",
    (jsonValue): AvailabilityCondition | undefined => {
      if (typeof jsonValue === "string") {
        return { questId: toQuestId("repair_haydens_barn"), state: "completed", type: "quest" };
      }
      return undefined;
    },
  ],
]);

const projectPredicate = (
  { predicate, value }: Extract<RequirementExpression, { predicate: string }>,
  context: RequirementContext,
  sourceLocation: SourceFieldLocation,
): AvailabilityCondition => {
  const jsonValue = toJsonValue(
    value,
    {
      fieldPath: sourceFieldPath(sourceLocation, predicate),
      sourcePath: sourceLocation.sourcePath,
    },
    new Set(),
  );

  const project = AVAILABILITY_PROJECTORS.get(predicate);
  const projected = project?.(jsonValue, context);
  if (projected) {
    return projected;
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

export { projectPredicate };
