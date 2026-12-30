import { seasonOrdinal } from "#lib/engine/domain-primitives.js";
import type {
  AvailabilityCondition,
  ItemId,
  PerkId,
  QuestId,
  Season,
  SkillId,
  VillagerId,
  Weather,
} from "#lib/types/tracker-data.js";
import type { QuestVisibility } from "#lib/types/visibility.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { isNonEmptyArray } from "#lib/utils/record.js";

/** Each omitted fact, & each key a lookup doesn't answer, evaluates as "unknown". */
interface AvailabilityContext {
  readonly acquiredItems?: Lookup<ItemId, boolean>;
  readonly hasUpperFloor?: boolean;
  readonly heartLevels?: Lookup<VillagerId, number>;
  readonly isDating?: boolean;
  readonly mineFloor?: number;
  readonly questStates?: Lookup<QuestId, QuestVisibility>;
  /** The latest season the player has reached. */
  readonly reachedSeason?: Season;
  readonly renown?: number;
  readonly season?: Season;
  readonly skillLevels?: Lookup<SkillId, number>;
  readonly time?: number;
  readonly unlockedPerks?: ReadonlySet<PerkId>;
  readonly weather?: Weather;
}

type AvailabilityValue = "unknown" | boolean;

interface DisplayBadges {
  readonly seasons?: readonly Season[];
  readonly timeRange?: readonly [number, number];
  readonly weathers?: readonly Weather[];
}

type ConditionByType = {
  readonly [Type in AvailabilityCondition["type"]]: Extract<AvailabilityCondition, { type: Type }>;
};

const evaluateCondition = <Type extends keyof ConditionByType>(
  type: Type,
  condition: ConditionByType[Type],
  context: AvailabilityContext,
): AvailabilityValue => conditionEvaluators[type](condition, context);

const evaluateAvailabilityCondition = (
  condition: AvailabilityCondition | undefined,
  context: AvailabilityContext,
): AvailabilityValue => (condition ? evaluateCondition(condition.type, condition, context) : true);

const conditionEvaluators: {
  [Type in keyof ConditionByType]: (
    condition: ConditionByType[Type],
    context: AvailabilityContext,
  ) => AvailabilityValue;
} = {
  all: (condition, context) => evaluateAll(condition.conditions, context),
  always: () => true,
  any: (condition, context) => evaluateAny(condition.conditions, context),
  dateUnlocked: () => "unknown",
  gamePredicate: () => "unknown",
  hasUpperFloor: (_condition, context) => context.hasUpperFloor ?? "unknown",
  heartLevel: (condition, context) => {
    const level = context.heartLevels?.get(condition.villagerId);
    return level === undefined ? "unknown" : level >= condition.level;
  },
  isDating: (_condition, context) => context.isDating ?? "unknown",
  itemAcquired: (condition, context) => context.acquiredItems?.get(condition.itemId) ?? "unknown",
  mineFloor: (condition, context) =>
    context.mineFloor === undefined ? "unknown" : context.mineFloor >= condition.floor,
  not: (condition, context) => {
    const value = evaluateAvailabilityCondition(condition.condition, context);
    return value === "unknown" ? "unknown" : !value;
  },
  perkUnlocked: (condition, context) =>
    context.unlockedPerks === undefined ? "unknown" : context.unlockedPerks.has(condition.perkId),
  quest: (condition, context) => {
    const state = context.questStates?.get(condition.questId);
    if (state === undefined) {
      return "unknown";
    }
    return state === condition.state || (condition.state === "available" && state === "completed");
  },
  reachedSeason: (condition, context) =>
    context.reachedSeason === undefined
      ? "unknown"
      : seasonOrdinal(context.reachedSeason) >= seasonOrdinal(condition.season),
  renownLevel: (condition, context) =>
    context.renown === undefined ? "unknown" : context.renown >= condition.level,
  season: (condition, context) =>
    context.season === undefined ? "unknown" : condition.seasons.includes(context.season),
  skillLevel: (condition, context) => {
    const level = context.skillLevels?.get(condition.skillId);
    return level === undefined ? "unknown" : level >= condition.level;
  },
  time: (condition, context) =>
    context.time === undefined
      ? "unknown"
      : timeMatches(condition.start, condition.end, context.time),
  weather: (condition, context) =>
    context.weather === undefined ? "unknown" : condition.weathers.includes(context.weather),
};

const extractDisplayBadges = (condition: AvailabilityCondition): Stateful<DisplayBadges> => {
  const badges: Stateful<DisplayBadges> = {};
  collectBadges(condition, badges);
  return badges;
};

const hasSelectiveSeasonCondition = (condition: AvailabilityCondition): boolean =>
  hasSelectiveSeasonConditionInSimplified(simplifyAvailabilityCondition(condition));

const simplifyAvailabilityCondition = (
  condition: AvailabilityCondition,
): AvailabilityCondition | undefined => {
  if (condition.type === "all" || condition.type === "any") {
    return simplifyGroup(condition);
  }
  return condition.type === "not" ? simplifyNegation(condition) : condition;
};

const simplifyGroup = (
  condition: ConditionByType["all"] | ConditionByType["any"],
): AvailabilityCondition | undefined => {
  const { type } = condition;
  const conditions = condition.conditions.flatMap((child) => {
    const simplified = simplifyAvailabilityCondition(child);
    if (!simplified) {
      return [];
    }
    return simplified.type === type ? simplified.conditions : [simplified];
  });
  if (type === "any" && conditions.some((child) => child.type === "always")) {
    return;
  }
  const remaining =
    type === "all" ? conditions.filter((child) => child.type !== "always") : conditions;
  if (!isNonEmptyArray(remaining)) {
    return;
  }
  return remaining.length === 1 ? remaining[0] : { conditions: remaining, type };
};

const simplifyNegation = (condition: ConditionByType["not"]): AvailabilityCondition => {
  const simplified = simplifyAvailabilityCondition(condition.condition);
  // Negating an unrestricted condition means "never", which must not collapse to unrestricted.
  if (!simplified) {
    return { condition: { type: "always" }, type: "not" };
  }
  return simplified.type === "not" ? simplified.condition : { condition: simplified, type: "not" };
};

const collectBadges = (condition: AvailabilityCondition, badges: Stateful<DisplayBadges>): void => {
  if (condition.type === "all" || condition.type === "any") {
    for (const child of condition.conditions) {
      collectBadges(child, badges);
    }
  } else if (condition.type === "not") {
    collectBadges(condition.condition, badges);
  } else {
    collectLeafBadge(condition, badges);
  }
};

const collectLeafBadge = (
  condition: AvailabilityCondition,
  badges: Stateful<DisplayBadges>,
): void => {
  if (condition.type === "season") {
    badges.seasons ??= condition.seasons;
  } else if (condition.type === "time") {
    badges.timeRange ??= [condition.start, condition.end];
  } else if (condition.type === "weather") {
    badges.weathers ??= condition.weathers;
  }
};

const evaluateAll = (
  conditions: readonly AvailabilityCondition[],
  context: AvailabilityContext,
): AvailabilityValue => {
  let hasUnknown = false;
  for (const condition of conditions) {
    const value = evaluateAvailabilityCondition(condition, context);
    if (value === false) {
      return false;
    }
    if (value === "unknown") {
      hasUnknown = true;
    }
  }
  return hasUnknown ? "unknown" : true;
};

const evaluateAny = (
  conditions: readonly AvailabilityCondition[],
  context: AvailabilityContext,
): AvailabilityValue => {
  let hasUnknown = false;
  for (const condition of conditions) {
    const value = evaluateAvailabilityCondition(condition, context);
    if (value === true) {
      return true;
    }
    if (value === "unknown") {
      hasUnknown = true;
    }
  }
  return hasUnknown ? "unknown" : false;
};

const hasSelectiveSeasonConditionInSimplified = (condition?: AvailabilityCondition): boolean => {
  switch (condition?.type) {
    case "all":
    case "any": {
      return condition.conditions.some(hasSelectiveSeasonConditionInSimplified);
    }
    case "always":
    case "dateUnlocked":
    case "gamePredicate":
    case "hasUpperFloor":
    case "heartLevel":
    case "isDating":
    case "itemAcquired":
    case "mineFloor":
    case "perkUnlocked":
    case "quest":
    case "reachedSeason":
    case "renownLevel":
    case "skillLevel":
    case "time":
    case undefined:
    case "weather": {
      return false;
    }
    case "not": {
      return hasSelectiveSeasonConditionInSimplified(condition.condition);
    }
    case "season": {
      return !(["spring", "summer", "fall", "winter"] as Season[]).every((season) =>
        condition.seasons.includes(season),
      );
    }
  }
};

/** A keyed fact source; a `ReadonlyMap` is one, & so is a defaulting adapter over a record. */
interface Lookup<Key, Value> {
  readonly get: (key: Key) => undefined | Value;
}

const timeMatches = (start: number, end: number, time: number): boolean =>
  start <= end ? time >= start && time <= end : time >= start || time <= end;

export {
  evaluateAvailabilityCondition,
  extractDisplayBadges,
  hasSelectiveSeasonCondition,
  simplifyAvailabilityCondition,
};
export type { AvailabilityContext, AvailabilityValue, DisplayBadges };
