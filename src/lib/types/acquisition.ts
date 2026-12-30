import type { Brand, InferOutput } from "valibot";

import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import type { NonEmptyArray } from "#lib/utils/record.js";

import type { AvailabilityLeafSchema } from "./tracker-data-schema/conditions.js";
import type { SourceSchema } from "./tracker-data-schema/sources.js";
import type { SourcedEntity } from "./tracker-data.js";

type ActivityId = Brand<"ActivityId"> & string;
/** Recursive edges require an explicit annotation; the schema owns all leaf payloads. */
type AvailabilityCondition =
  | { readonly condition: AvailabilityCondition; readonly type: "not" }
  | { readonly conditions: NonEmptyArray<AvailabilityCondition>; readonly type: "all" }
  | { readonly conditions: NonEmptyArray<AvailabilityCondition>; readonly type: "any" }
  | DeepReadonly<InferOutput<typeof AvailabilityLeafSchema>>;
/** Reviewed cutscenes with no native player-facing name. */
const CUTSCENE_SOURCE_IDS = ["elsie_dating_tutorial", "great_bird_0"] as const;
type CutsceneSourceId = (typeof CUTSCENE_SOURCE_IDS)[number];
const DATE_INSPIRATION_DROP_ACTIVITIES = ["dig_site", "fish", "mines_chest"] as const;
type JsonValue =
  | { readonly [key: string]: JsonValue }
  | boolean
  | null
  | number
  | readonly JsonValue[]
  | string;
type LocationId = Brand<"LocationId"> & string;
type MonsterId = Brand<"MonsterId"> & string;
type Source = DeepReadonly<InferOutput<typeof SourceSchema>>;
type SourceTuple = SourcedEntity["sources"];
type StationId = Brand<"StationId"> & string;
/** Purchasable home & farm upgrades; each id is also the upgraded item's id. */
const UPGRADE_IDS = ["adept_kitchen", "cozy_kitchen", "farm_bridge", "stairs"] as const;
type UpgradeId = (typeof UPGRADE_IDS)[number];
type WaterType = Brand<"WaterType"> & string;

export { CUTSCENE_SOURCE_IDS, DATE_INSPIRATION_DROP_ACTIVITIES, UPGRADE_IDS };
export type {
  ActivityId,
  AvailabilityCondition,
  CutsceneSourceId,
  JsonValue,
  LocationId,
  MonsterId,
  Source,
  SourceTuple,
  StationId,
  UpgradeId,
  WaterType,
};
