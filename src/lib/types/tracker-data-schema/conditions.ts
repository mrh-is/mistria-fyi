import {
  array,
  boolean,
  lazy,
  literal,
  null_,
  optional,
  picklist,
  record,
  strictObject,
  string,
  union,
  variant,
} from "valibot";
import type { GenericSchema } from "valibot";

import type { AvailabilityCondition, JsonValue } from "../acquisition.js";
import type { VisibilityCondition } from "../visibility.js";
import {
  craftingStationId,
  finiteNumber,
  id,
  nonEmpty,
  questType,
  season,
  weather,
} from "./fields.js";

// Only the recursive edges need explicit types (TypeScript cannot infer a lazy cycle).
// Leaf fields and every nonrecursive entity are inferred directly from their schemas.
const VisibilityLeafSchema = variant("type", [
  strictObject({ type: literal("always") }),
  strictObject({ biomeId: id("MinesBiomeId"), type: literal("biomeReached") }),
  strictObject({ type: literal("hasUpperFloor") }),
  strictObject({ level: finiteNumber, type: literal("heartLevel"), villagerId: id("VillagerId") }),
  strictObject({
    questId: id("QuestId"),
    type: literal("heartQuestLevel"),
    villagerId: id("VillagerId"),
  }),
  strictObject({ type: literal("isDating") }),
  strictObject({ type: literal("married"), villagerId: id("VillagerId") }),
  strictObject({ floor: finiteNumber, type: literal("mineFloor") }),
  strictObject({ mountAppearanceId: id("MountAppearanceId"), type: literal("mountVisible") }),
  strictObject({ perkId: id("PerkId"), type: literal("perkTierReached") }),
  strictObject({ perkId: id("PerkId"), type: literal("perkUnlocked") }),
  strictObject({ questId: id("QuestId"), type: literal("previousTownRank") }),
  strictObject({ questId: id("QuestId"), type: literal("questAvailable") }),
  strictObject({ questType, type: literal("questCategoryVisible") }),
  strictObject({ questId: id("QuestId"), type: literal("questCompleted") }),
  strictObject({ season, type: literal("reachedSeason") }),
  strictObject({ recipeId: id("RecipeId"), type: literal("recipeVisible") }),
  strictObject({ level: finiteNumber, type: literal("renownLevel") }),
  strictObject({ level: finiteNumber, skillId: id("SkillId"), type: literal("skillLevel") }),
  strictObject({ stationId: craftingStationId, type: literal("station") }),
  strictObject({
    state: picklist(["available", "completed"]),
    storeId: id("StoreId"),
    type: literal("storeUnlock"),
  }),
  strictObject({ type: literal("villagerKnown"), villagerId: id("VillagerId") }),
]);

const VisibilitySchema: GenericSchema<unknown, VisibilityCondition> = lazy(() =>
  variant("type", [
    VisibilityLeafSchema,
    strictObject({ conditions: nonEmpty(VisibilitySchema), type: literal("and") }),
    strictObject({ conditions: nonEmpty(VisibilitySchema), type: literal("or") }),
  ]),
);

const JsonValueSchema: GenericSchema<unknown, JsonValue> = lazy(() =>
  union([
    null_(),
    boolean(),
    finiteNumber,
    string(),
    array(JsonValueSchema),
    record(string(), JsonValueSchema),
  ]),
);

const AVAILABILITY_LEAVES = [
  strictObject({ type: literal("always") }),
  strictObject({ level: finiteNumber, type: literal("renownLevel") }),
  strictObject({ dateId: optional(id("DateId")), type: literal("dateUnlocked") }),
  strictObject({
    predicate: string(),
    type: literal("gamePredicate"),
    value: JsonValueSchema,
  }),
  strictObject({ type: literal("hasUpperFloor") }),
  strictObject({ level: finiteNumber, type: literal("heartLevel"), villagerId: id("VillagerId") }),
  strictObject({ type: literal("isDating") }),
  strictObject({ itemId: id("ItemId"), type: literal("itemAcquired") }),
  strictObject({ floor: finiteNumber, type: literal("mineFloor") }),
  strictObject({ perkId: id("PerkId"), type: literal("perkUnlocked") }),
  strictObject({
    questId: id("QuestId"),
    state: picklist(["available", "completed"]),
    type: literal("quest"),
  }),
  strictObject({ season, type: literal("reachedSeason") }),
  strictObject({ seasons: nonEmpty(season), type: literal("season") }),
  strictObject({ level: finiteNumber, skillId: id("SkillId"), type: literal("skillLevel") }),
  strictObject({ end: finiteNumber, start: finiteNumber, type: literal("time") }),
  strictObject({ type: literal("weather"), weathers: array(weather) }),
] as const;

const AvailabilityLeafSchema = variant("type", AVAILABILITY_LEAVES);

const AvailabilitySchema: GenericSchema<unknown, AvailabilityCondition> = lazy(() =>
  variant("type", [
    AvailabilityLeafSchema,
    strictObject({ conditions: nonEmpty(AvailabilitySchema), type: literal("all") }),
    strictObject({ conditions: nonEmpty(AvailabilitySchema), type: literal("any") }),
    strictObject({ condition: AvailabilitySchema, type: literal("not") }),
  ]),
);

export { AvailabilityLeafSchema, AvailabilitySchema, VisibilityLeafSchema, VisibilitySchema };
