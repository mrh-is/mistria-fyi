import type { Brand, InferOutput } from "valibot";

import type { NonEmptyArray } from "#lib/utils/record.js";

import type { AvailabilityLeafSchema, SourceSchema } from "./tracker-data-schema.js";
import type { SourcedEntity } from "./tracker-data.js";

export type ActivityId = Brand<"ActivityId"> & string;
/** Recursive edges require an explicit annotation; the schema owns all leaf payloads. */
export type AvailabilityCondition =
  | { type: "all"; conditions: NonEmptyArray<AvailabilityCondition> }
  | { type: "any"; conditions: NonEmptyArray<AvailabilityCondition> }
  | { type: "not"; condition: AvailabilityCondition }
  | InferOutput<typeof AvailabilityLeafSchema>;
/** Reviewed cutscenes with no native player-facing name. */
export const CUTSCENE_SOURCE_IDS = ["elsie_dating_tutorial", "great_bird_0"] as const;
export type CutsceneSourceId = (typeof CUTSCENE_SOURCE_IDS)[number];
export const DATE_INSPIRATION_DROP_ACTIVITIES = ["dig_site", "fish", "mines_chest"] as const;
export type JsonValue =
  | { [key: string]: JsonValue }
  | boolean
  | JsonValue[]
  | null
  | number
  | string;
export type LocationId = Brand<"LocationId"> & string;
export type MonsterId = Brand<"MonsterId"> & string;
export type Source = InferOutput<typeof SourceSchema>;
export type SourceTuple = SourcedEntity["sources"];
export type StationId = Brand<"StationId"> & string;
/** Purchasable home & farm upgrades; each id is also the upgraded item's id. */
export const UPGRADE_IDS = ["adept_kitchen", "cozy_kitchen", "farm_bridge", "stairs"] as const;
export type UpgradeId = (typeof UPGRADE_IDS)[number];
export type WaterType = Brand<"WaterType"> & string;
