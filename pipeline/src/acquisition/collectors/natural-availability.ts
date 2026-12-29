import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import type { AvailabilityCondition, WaterType } from "#lib/types/acquisition.js";
import type { Season, Weather } from "#lib/types/tracker-data.js";
import { SEASONS, WEATHERS } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { isNonEmptyArray } from "#lib/utils/record.js";
import type { NonEmptyArray } from "#lib/utils/record.js";

import {
  describeLocation,
  expectNumberArray,
  expectOneOf,
  expectStringArray,
  optionalField,
} from "../../data-shapes.js";
import type { SourceFieldLocation } from "../../data-shapes.js";
import { toWaterType } from "../../ids.js";

const appendNaturalTimeCondition = (
  data: Readonly<Record<string, unknown>>,
  conditions: Mutable<AvailabilityCondition[]>,
): void => {
  const hours = parseHours(data);
  if (hours) {
    conditions.push({ end: hours[1], start: hours[0], type: "time" });
  }
};

const naturalAvailabilityConditions = (
  data: Readonly<Record<string, unknown>>,
): AvailabilityCondition[] => {
  const conditions: AvailabilityCondition[] = [];
  const seasons = parseSeasons(data);
  if (seasons) {
    conditions.push({ seasons, type: "season" });
  }

  const weathers = parseWeathers(data);
  if (weathers) {
    conditions.push({ type: "weather", weathers });
  }

  appendNaturalTimeCondition(data, conditions);
  return conditions;
};

const buildNaturalAvailability = (
  data: Readonly<Record<string, unknown>>,
): AvailabilityCondition | undefined => {
  const conditions = naturalAvailabilityConditions(data);

  if (!isNonEmptyArray(conditions)) {
    return undefined;
  }
  if (conditions.length === 1) {
    return simplifyAvailabilityCondition(conditions[0]);
  }
  return simplifyAvailabilityCondition({ conditions, type: "all" });
};

const WATER_TYPES = ["ocean", "pond", "river"];

/** The start & end hours at `data.hours`, or `undefined` when it's absent or `false`. */
const parseHours = (data: Readonly<Record<string, unknown>>): [number, number] | undefined =>
  optionalField(data, "hours", (value, context) => {
    if (value === false) {
      return;
    }
    const hours = expectNumberArray(value, context);
    if (hours.length !== 2) {
      throw new Error(`Expected a start & end hour for ${describeLocation(context)}`);
    }
    return [hours[0], hours[1]];
  });

/**
 * The names at `data[key]` that limit where, when, or how something is found, or `undefined` when
 * the field is absent or `false`, which both mean no limit. An empty list or a repeated name throws,
 * because either could pass for no limit.
 */
const parseLimit = (
  data: Readonly<Record<string, unknown>>,
  key: string,
): NonEmptyArray<string> | undefined =>
  optionalField(data, key, (value, context) => {
    if (value === false) {
      return;
    }
    const names = stringOrStringArray(value, context);
    if (!isNonEmptyArray(names) || new Set(names).size !== names.length) {
      throw new Error(
        `Expected unique names for ${describeLocation(context)}, got ${JSON.stringify(value)}`,
      );
    }
    return names;
  });

const parseSeasons = (
  data: Readonly<Record<string, unknown>>,
): NonEmptyArray<Season> | undefined => {
  const seasons = parseLimit(data, "seasons")?.map((season) =>
    expectOneOf(SEASONS, season, "seasons"),
  );
  return seasons && isNonEmptyArray(seasons) && seasons.length < SEASONS.length
    ? seasons
    : undefined;
};

const parseWaterTypes = (
  data: Readonly<Record<string, unknown>>,
): NonEmptyArray<WaterType> | undefined => {
  const waterTypes = parseLimit(data, "water_type")?.map((type) =>
    toWaterType(expectOneOf(WATER_TYPES, type, "water_type")),
  );
  return waterTypes && isNonEmptyArray(waterTypes) && waterTypes.length < WATER_TYPES.length
    ? waterTypes
    : undefined;
};

const parseWeathers = (data: Readonly<Record<string, unknown>>): undefined | Weather[] =>
  parseLimit(data, "weather")?.map((weather) => expectOneOf(WEATHERS, weather, "weather"));

/** Normalizes a TOML field that is either a single string or an array of strings. */
const stringOrStringArray = (value: unknown, context: SourceFieldLocation): string[] =>
  typeof value === "string" ? [value] : expectStringArray(value, context);

export { buildNaturalAvailability, parseLimit, parseWaterTypes };
