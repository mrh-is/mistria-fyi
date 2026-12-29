import type { MinesBiomeId, SkillId, StoreId, TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import type { PipelineSource as AcquisitionSource } from "../acquisition/pipeline-source.js";
import { ALWAYS_VISIBLE, visibilityOf } from "./visibility-condition.js";

interface FlatPerkInfo {
  readonly skillId: SkillId;
  readonly tier: number;
}

interface SourceVisibilityContext {
  readonly biomeFloor: (biomeId: MinesBiomeId) => number | undefined;
  readonly perks: Readonly<Record<string, FlatPerkInfo>>;
  readonly perkTierLevels: TrackerData["perkTierLevels"];
  readonly recipes: TrackerData["recipes"];
  readonly stations: TrackerData["stations"];
  readonly storeVisibility: Readonly<Record<StoreId, VisibilityCondition>>;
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
  storeVisibility: Readonly<Record<StoreId, VisibilityCondition>>,
): VisibilityCondition => storeVisibility[storeId] ?? ALWAYS_VISIBLE;

export { andSimplify, orSimplify, storeGateCondition };
export type { FlatPerkInfo, SourcesByType, SourceVisibilityContext };
