import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import { WEATHERS } from "#lib/types/tracker-data.js";
import { hasKey } from "#lib/utils/record.js";

import { isValidConditionObject, validateConditionFields } from "./conditions.js";
import type { ConditionValidationContext } from "./diagnostics.js";
import { malformed } from "./diagnostics.js";
import {
  SEASON_VALUES,
  reference,
  requireNumber,
  requireString,
  requireStringArray,
} from "./fields.js";
import { getDenseJsonArrayValues, isJsonValue } from "./json-values.js";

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

const WEATHER_VALUES = new Set<string>(WEATHERS);

const validateAvailabilityAll = (
  value: Readonly<Record<string, unknown>>,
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
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  if ("dateId" in value && requireString(value, "dateId", target)) {
    reference("date", value.dateId, { ...target, fieldPath: `${fieldPath}.dateId` });
  }
};

const validateAvailabilityGamePredicate = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  requireString(value, "predicate", target);
  if (!isJsonValue(value.value, new Set())) {
    malformed("Expected a JSON value", { ...target, fieldPath: `${fieldPath}.value` });
  }
};

const validateAvailabilityItemAcquired = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  reference("item", value.itemId, { ...target, fieldPath: `${fieldPath}.itemId` });
};

const validateAvailabilityHeartLevel = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  requireNumber(value, "level", target);
  if (requireString(value, "villagerId", target)) {
    reference("villager", value.villagerId, { ...target, fieldPath: `${fieldPath}.villagerId` });
  }
};

const validateAvailabilityMineFloor = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "floor", target);
};

const validateAvailabilityRenownLevel = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "level", target);
};

const validateAvailabilityNot = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  validateAvailability(value.condition, { ...target, fieldPath: `${fieldPath}.condition` });
};

const validateAvailabilityPerkUnlocked = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  if (requireString(value, "perkId", target)) {
    reference("perk", value.perkId, { ...target, fieldPath: `${fieldPath}.perkId` });
  }
};

const validateAvailabilityQuest = (
  value: Readonly<Record<string, unknown>>,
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
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  if (requireString(value, "season", target) && !SEASON_VALUES.has(value.season)) {
    malformed(`Unknown season "${value.season}"`, { ...target, fieldPath: `${fieldPath}.season` });
  }
};

const validateAvailabilitySeason = (
  value: Readonly<Record<string, unknown>>,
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
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  requireNumber(value, "level", target);
  if (requireString(value, "skillId", target)) {
    reference("skill", value.skillId, { ...target, fieldPath: `${fieldPath}.skillId` });
  }
};

const validateAvailabilityTime = (
  value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  requireNumber(value, "end", target);
  requireNumber(value, "start", target);
};

const validateAvailabilityWeather = (
  value: Readonly<Record<string, unknown>>,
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
  _value: Readonly<Record<string, unknown>>,
  target: ConditionValidationContext<object>,
): void => {
  const { fieldPath } = target;
  malformed("Expected a known availability type", { ...target, fieldPath: `${fieldPath}.type` });
};

const AVAILABILITY_VALIDATORS = new Map<
  string,
  (value: Readonly<Record<string, unknown>>, context: ConditionValidationContext<object>) => void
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

const dispatchAvailability = (
  type: unknown,
  value: Readonly<Record<string, unknown>>,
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

export { validateAvailability };
