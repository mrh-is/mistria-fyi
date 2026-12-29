import type { VisibilityCondition } from "#lib/types/visibility.js";
import { lookup } from "#lib/utils/record.js";

import type { PipelineSource as AcquisitionSource } from "../acquisition/pipeline-source.js";
import { toQuestId } from "../ids.js";
import { SECRET_CHEST_UNLOCK_QUESTS } from "../overrides/game-facts.js";
import type { SourceVisibilityContext, SourcesByType } from "./source-visibility.js";
import { andSimplify, storeGateCondition } from "./source-visibility.js";
import { ALWAYS_VISIBLE } from "./visibility-condition.js";

const unconditionalEntitySource = (): VisibilityCondition => ALWAYS_VISIBLE;

const entityGateForSecretChest = (
  source: Extract<AcquisitionSource, { type: "secret_chest" }>,
): VisibilityCondition => {
  const questId = SECRET_CHEST_UNLOCK_QUESTS.get(source.locationId);
  if (questId === undefined) {
    throw new Error(`No reviewed secret chest gate for location ${source.locationId}`);
  }
  return { questId, type: "questCompleted" };
};

const entityGateForRecipe = (
  source: Extract<AcquisitionSource, { type: "recipe" }>,
  ctx: SourceVisibilityContext,
): VisibilityCondition => lookup(ctx.recipes, source.recipeId)?.visibility ?? ALWAYS_VISIBLE;

const entityGateForBaitFish = (): VisibilityCondition => ({
  questId: toQuestId("apiaries_and_terrariums"),
  type: "questCompleted",
});

const entityGateForHorseStatue = (
  source: Extract<AcquisitionSource, { type: "horse_statue" }>,
): VisibilityCondition =>
  // A perk's own gate is the mount it names, which `assignMountVisibility` resolves.
  "questId" in source ? { questId: source.questId, type: "questAvailable" } : ALWAYS_VISIBLE;

const entityGateForFestival = (
  source: Extract<AcquisitionSource, { type: "festival" }>,
  ctx: SourceVisibilityContext,
): VisibilityCondition =>
  source.storeId === undefined
    ? ALWAYS_VISIBLE
    : storeGateCondition(source.storeId, ctx.storeVisibility);

const entityGateForMine = (
  source: Extract<AcquisitionSource, { type: "mine_fish" | "mine" }>,
  ctx: SourceVisibilityContext,
): VisibilityCondition => {
  const floor = source.biomeId === undefined ? undefined : ctx.biomeFloor(source.biomeId);
  return floor === undefined ? ALWAYS_VISIBLE : { floor, type: "mineFloor" };
};

const entityGateForMineFloor = (
  source: Extract<AcquisitionSource, { type: "mine_floor" }>,
): VisibilityCondition => ({ floor: source.floor, type: "mineFloor" });

const entityGateForMinesChest = (
  source: Extract<AcquisitionSource, { type: "mines_chest" | "mines_dig_site" }>,
  ctx: SourceVisibilityContext,
): VisibilityCondition => {
  const floor = ctx.biomeFloor(source.biomeId);
  const minesCondition: VisibilityCondition =
    floor === undefined ? ALWAYS_VISIBLE : { floor, type: "mineFloor" };
  const perkCondition: VisibilityCondition =
    source.perkId === undefined ? ALWAYS_VISIBLE : { perkId: source.perkId, type: "perkUnlocked" };
  return andSimplify([minesCondition, perkCondition]);
};

const entityGateForPerk = (
  source: Extract<AcquisitionSource, { type: "perk_drop" | "perk" | "ritual_chamber" }>,
): VisibilityCondition => ({ perkId: source.perkId, type: "perkUnlocked" });

const entityGateForQuest = (
  source: Extract<AcquisitionSource, { type: "quest" }>,
): VisibilityCondition => ({ questId: source.questId, type: "questCompleted" });

const entityGateForRenown = (
  source: Extract<AcquisitionSource, { type: "renown" }>,
): VisibilityCondition => ({ level: source.level, type: "renownLevel" });

const entityGateForScrollBundle = (
  source: Extract<AcquisitionSource, { type: "scroll_bundle" }>,
  ctx: SourceVisibilityContext,
): VisibilityCondition => storeGateCondition(source.storeId, ctx.storeVisibility);

const entityGateForStore = (
  source: Extract<AcquisitionSource, { type: "store" | "upgrade" }>,
  ctx: SourceVisibilityContext,
): VisibilityCondition => storeGateCondition(source.storeId, ctx.storeVisibility);

const ENTITY_SOURCE_GATES: {
  [Tag in keyof SourcesByType]: (
    source: SourcesByType[Tag],
    ctx: SourceVisibilityContext,
  ) => VisibilityCondition;
} = {
  animal_product: unconditionalEntitySource,
  artifact_dig: unconditionalEntitySource,
  artifact_replicator: unconditionalEntitySource,
  bait_fish: entityGateForBaitFish,
  breed: unconditionalEntitySource,
  bug_catch: unconditionalEntitySource,
  chicken_statue: unconditionalEntitySource,
  crop: unconditionalEntitySource,
  cutscene: unconditionalEntitySource,
  date: unconditionalEntitySource,
  date_inspiration: unconditionalEntitySource,
  date_inspiration_drop: unconditionalEntitySource,
  default: unconditionalEntitySource,
  dive: unconditionalEntitySource,
  donate_item: unconditionalEntitySource,
  engagement: unconditionalEntitySource,
  equipment: unconditionalEntitySource,
  festival: entityGateForFestival,
  festival_activity: unconditionalEntitySource,
  fish: unconditionalEntitySource,
  fish_trap: unconditionalEntitySource,
  forage: unconditionalEntitySource,
  horse_statue: entityGateForHorseStatue,
  letter: unconditionalEntitySource,
  lost_and_found: unconditionalEntitySource,
  mine: entityGateForMine,
  mine_fish: entityGateForMine,
  mine_floor: entityGateForMineFloor,
  mines_chest: entityGateForMinesChest,
  mines_dig_site: entityGateForMinesChest,
  monster: unconditionalEntitySource,
  monster_feed: unconditionalEntitySource,
  museum_donation: unconditionalEntitySource,
  perk: entityGateForPerk,
  perk_drop: entityGateForPerk,
  proposal: unconditionalEntitySource,
  quest: entityGateForQuest,
  reach_day: unconditionalEntitySource,
  recipe: entityGateForRecipe,
  renown: entityGateForRenown,
  ritual_chamber: entityGateForPerk,
  scroll_bundle: entityGateForScrollBundle,
  secret_chest: entityGateForSecretChest,
  ship_item: unconditionalEntitySource,
  spouseGift: unconditionalEntitySource,
  station: unconditionalEntitySource,
  store: entityGateForStore,
  treasure_chest: unconditionalEntitySource,
  tree: unconditionalEntitySource,
  upgrade: entityGateForStore,
  wedding: unconditionalEntitySource,
  wishing_well: unconditionalEntitySource,
};

const acquisitionSourceCondition = <Tag extends keyof SourcesByType>(
  source: SourcesByType[Tag],
  type: Tag,
  ctx: SourceVisibilityContext,
): VisibilityCondition => ENTITY_SOURCE_GATES[type](source, ctx);

export { acquisitionSourceCondition };
