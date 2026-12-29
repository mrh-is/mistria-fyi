import type { MinesBiomeId, SkillId, StoreId, TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import type { PipelineSource as AcquisitionSource } from "../acquisition/pipeline-source.js";
import { ALWAYS_VISIBLE, visibilityOf } from "./visibility-condition.js";

interface FlatPerkInfo {
  skillId: SkillId;
  tier: number;
}

interface SourceVisibilityContext {
  biomeFloor: (biomeId: MinesBiomeId) => number | undefined;
  perks: Record<string, FlatPerkInfo>;
  perkTierLevels: TrackerData["perkTierLevels"];
  recipes: TrackerData["recipes"];
  stations: TrackerData["stations"];
  storeVisibility: Record<StoreId, VisibilityCondition>;
}

type SourcesByType = {
  [Tag in AcquisitionSource["type"]]: Extract<AcquisitionSource, { type: Tag }>;
};

const andSimplify = (conditions: VisibilityCondition[]): VisibilityCondition => {
  if (conditions.length === 0) {
    return ALWAYS_VISIBLE;
  }
  if (conditions.length === 1) {
    return conditions[0];
  }
  return visibilityOf("and", conditions);
};

const orSimplify = (conditions: VisibilityCondition[]): VisibilityCondition => {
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
  storeVisibility: Record<StoreId, VisibilityCondition>,
): VisibilityCondition => storeVisibility[storeId] ?? ALWAYS_VISIBLE;

export { andSimplify, orSimplify, storeGateCondition };
export type { FlatPerkInfo, SourcesByType, SourceVisibilityContext };
