import type { StoreId, TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { lookup } from "#lib/utils/record.js";

import type { PipelineSource as AcquisitionSource } from "../acquisition/pipeline-source.js";
import { ALWAYS_VISIBLE, visibilityOf } from "./visibility-condition.js";

interface SourceVisibilityContext {
  readonly perks: ReadonlySet<string>;
  readonly recipes: TrackerData["recipes"];
  readonly stations: TrackerData["stations"];
  readonly stores: TrackerData["stores"];
}

type SourcesByType = {
  [Tag in AcquisitionSource["type"]]: Extract<AcquisitionSource, { type: Tag }>;
};

const andSimplify = (conditions: readonly VisibilityCondition[]): VisibilityCondition => {
  if (conditions.length === 0) {
    return ALWAYS_VISIBLE;
  }
  if (conditions.length === 1) {
    return conditions[0];
  }
  return visibilityOf("and", conditions);
};

const orSimplify = (conditions: readonly VisibilityCondition[]): VisibilityCondition => {
  if (conditions.length === 0) {
    return ALWAYS_VISIBLE;
  }
  if (conditions.length === 1) {
    return conditions[0];
  }
  return visibilityOf("or", conditions);
};

const storeGateCondition = (
  storeId: StoreId,
  stores: TrackerData["stores"],
  state: "available" | "completed" = "completed",
): VisibilityCondition =>
  lookup(stores, storeId)?.visibility ? { state, storeId, type: "storeUnlock" } : ALWAYS_VISIBLE;

export { andSimplify, orSimplify, storeGateCondition };
export type { SourcesByType, SourceVisibilityContext };
