import type { VisibilityCondition } from "#lib/types/visibility.js";
import { lookup } from "#lib/utils/record.js";

import type { PipelineSource as AcquisitionSource } from "../acquisition/pipeline-source.js";
import { availabilityToVisibility, toAvailableVisibility } from "./availability-projection.js";
import { acquisitionSourceCondition } from "./entity-gates.js";
import type { SourceVisibilityContext, SourcesByType } from "./source-visibility.js";
import { andSimplify, storeGateCondition } from "./source-visibility.js";
import { ALWAYS_VISIBLE } from "./visibility-condition.js";

interface SourceVisibility {
  readonly entity: VisibilityCondition;
  readonly source: VisibilityCondition;
}

const unconditionalSource = (
  _source: AcquisitionSource,
  _ctx: SourceVisibilityContext,
  entity: VisibilityCondition,
): SourceVisibility => ({ entity, source: ALWAYS_VISIBLE });

const sourceGateForMineFloor = (
  _source: AcquisitionSource,
  _ctx: SourceVisibilityContext,
  entity: VisibilityCondition,
): SourceVisibility => ({ entity, source: entity });

const sourceGateForMinesChest = (
  source: Extract<AcquisitionSource, { type: "mines_chest" | "mines_dig_site" }>,
  ctx: SourceVisibilityContext,
  entity: VisibilityCondition,
): SourceVisibility => {
  const floor = ctx.biomeFloor(source.biomeId);
  const minesCondition: VisibilityCondition =
    floor === undefined ? ALWAYS_VISIBLE : { floor, type: "mineFloor" };
  return {
    entity,
    source: minesCondition,
  };
};

const sourceGateForPerk = (
  source: Extract<AcquisitionSource, { type: "perk" }>,
  ctx: SourceVisibilityContext,
  entity: VisibilityCondition,
): SourceVisibility => {
  const perk = lookup(ctx.perks, source.perkId);
  const level = perk ? ctx.perkTierLevels[perk.tier - 1] : undefined;
  return {
    entity,
    source:
      perk && level !== undefined
        ? { level, skillId: perk.skillId, type: "skillLevel" }
        : ALWAYS_VISIBLE,
  };
};

const sourceGateForHorseStatue = (
  source: Extract<AcquisitionSource, { type: "horse_statue" }>,
  _ctx: SourceVisibilityContext,
  entity: VisibilityCondition,
): SourceVisibility => ({
  entity,
  source:
    "questId" in source ? { questId: source.questId, type: "questAvailable" } : ALWAYS_VISIBLE,
});

const sourceGateForQuest = (
  source: Extract<AcquisitionSource, { type: "quest" }>,
  _ctx: SourceVisibilityContext,
  entity: VisibilityCondition,
): SourceVisibility => ({
  entity,
  source: { questId: source.questId, type: "questAvailable" },
});

const sourceGateForScrollBundle = (
  source: Extract<AcquisitionSource, { type: "scroll_bundle" | "store" }>,
  ctx: SourceVisibilityContext,
  entity: VisibilityCondition,
): SourceVisibility => {
  const storeGate = storeGateCondition(source.storeId, ctx.storeVisibility);
  const stockGate = source.stockGate ?? ALWAYS_VISIBLE;
  return {
    entity: andSimplify([entity, stockGate]),
    source: andSimplify([toAvailableVisibility(storeGate), toAvailableVisibility(stockGate)]),
  };
};

const ACQUISITION_SOURCE_GATES: {
  [Tag in keyof SourcesByType]: (
    source: SourcesByType[Tag],
    ctx: SourceVisibilityContext,
    entity: VisibilityCondition,
  ) => SourceVisibility;
} = {
  animal_product: unconditionalSource,
  artifact_dig: unconditionalSource,
  artifact_replicator: unconditionalSource,
  bait_fish: unconditionalSource,
  breed: unconditionalSource,
  bug_catch: unconditionalSource,
  chicken_statue: unconditionalSource,
  crop: unconditionalSource,
  cutscene: unconditionalSource,
  date: unconditionalSource,
  date_inspiration: unconditionalSource,
  date_inspiration_drop: unconditionalSource,
  default: unconditionalSource,
  dive: unconditionalSource,
  donate_item: unconditionalSource,
  engagement: unconditionalSource,
  equipment: unconditionalSource,
  festival: unconditionalSource,
  festival_activity: unconditionalSource,
  fish: unconditionalSource,
  fish_trap: unconditionalSource,
  forage: unconditionalSource,
  horse_statue: sourceGateForHorseStatue,
  letter: unconditionalSource,
  lost_and_found: unconditionalSource,
  mine: unconditionalSource,
  mine_fish: unconditionalSource,
  mine_floor: sourceGateForMineFloor,
  mines_chest: sourceGateForMinesChest,
  mines_dig_site: sourceGateForMinesChest,
  monster: unconditionalSource,
  monster_feed: unconditionalSource,
  museum_donation: unconditionalSource,
  perk: sourceGateForPerk,
  perk_drop: unconditionalSource,
  proposal: unconditionalSource,
  quest: sourceGateForQuest,
  reach_day: unconditionalSource,
  recipe: sourceGateForMineFloor,
  renown: unconditionalSource,
  ritual_chamber: unconditionalSource,
  scroll_bundle: sourceGateForScrollBundle,
  secret_chest: sourceGateForMineFloor,
  ship_item: unconditionalSource,
  spouseGift: unconditionalSource,
  station: unconditionalSource,
  store: sourceGateForScrollBundle,
  treasure_chest: unconditionalSource,
  tree: unconditionalSource,
  upgrade: unconditionalSource,
  wedding: unconditionalSource,
  wishing_well: unconditionalSource,
};

const acquisitionSourceConditions = <Tag extends keyof SourcesByType>(
  source: SourcesByType[Tag],
  type: Tag,
  ctx: SourceVisibilityContext,
): SourceVisibility => {
  const entity = acquisitionSourceCondition(source, type, ctx);

  return ACQUISITION_SOURCE_GATES[type](source, ctx, entity);
};

const computeSourceConditions = (
  source: AcquisitionSource,
  ctx: SourceVisibilityContext,
): { entity: VisibilityCondition; source: VisibilityCondition } => {
  const variant = acquisitionSourceConditions(source, source.type, ctx);
  const availabilityEntity = availabilityToVisibility(
    "availability" in source ? source.availability : undefined,
  );
  const availabilitySource = toAvailableVisibility(availabilityEntity);

  return {
    entity: andSimplify([variant.entity, availabilityEntity]),
    source: andSimplify([variant.source, availabilitySource]),
  };
};

export { computeSourceConditions };
