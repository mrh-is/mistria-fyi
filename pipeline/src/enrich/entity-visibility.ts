import type {
  MinesBiomeId,
  QuestId,
  SkillId,
  SourcedEntity,
  SpellId,
  StoreId,
  TrackerData,
  VillagerId,
} from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { lookup, mapNonEmpty } from "#lib/utils/record.js";

import type { PipelineSource as AcquisitionSource } from "../acquisition/pipeline-source.js";
import { resolveToVisibility } from "../acquisition/requirement-projector.js";
import { tableAt, tableEntries, tablesIn } from "../data-shapes.js";
import type { CutsceneQuestMap } from "../extract/cutscene-quest-map.js";
import type { QuestChainData } from "../extract/quest-chains.js";
import { toAlmanacCategoryId, toQuestId, toSkillId, toStoreId, toVillagerId } from "../ids.js";
import {
  ALMANAC_SECTION_UNLOCK_QUESTS,
  CROWN_QUEST_GATE,
  HAYDENS_BARN_GATE,
  SECRET_CHEST_UNLOCK_QUESTS,
  SPELL_MINE_FLOORS,
  SPELL_SOURCES,
  STORE_UNLOCK_QUESTS,
  VILLAGER_GATES,
} from "../overrides/game-facts.js";
import { getCutsceneRecords } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import type { RequirementExpression } from "../parse/requirements.js";
import { availabilityToVisibility, toAvailableVisibility } from "./availability-projection.js";
import { ALWAYS_VISIBLE, simplifyCondition, visibilityOf } from "./visibility-condition.js";

/**
 * Crown requests start once Town Rank reaches Iron Star (renown level 40). The game then waits a
 * few days before the first request and offers one per week; visibility ignores that cooldown.
 */
const CROWN_QUEST_RENOWN_LEVEL = CROWN_QUEST_GATE.value;

/**
 * Hardcoded store → unlock-quest gates (see pipeline/README.md, reviewed game facts). Stores not listed here (including
 * Taliferro and Stillwell, who have no `stores.toml` entry of their own) are always visible.
 */

/** Hardcoded villager gates (see pipeline/README.md, reviewed game facts). Villagers not listed here are always visible. */

/**
 * The six barn animals gated behind Hayden's barn repair (see pipeline/README.md, reviewed game facts). Chicken and cow are
 * the only two starting animals and remain always-visible.
 */
const HAYDENS_BARN_UNLOCK_QUEST = HAYDENS_BARN_GATE.value;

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

const assignEntityVisibility = (
  trackerData: TrackerData,
  cutsceneMap: CutsceneQuestMap,
  fiddle: ParsedGameData,
  questChains: QuestChainData,
): void => {
  const ctx: SourceVisibilityContext = {
    biomeFloor: (biomeId) =>
      trackerData.mines.biomes.find((biome) => biome.id === biomeId)?.floors.start,
    perkTierLevels: trackerData.perkTierLevels,
    perks: buildFlatPerks(trackerData.skills),
    recipes: trackerData.recipes,
    stations: trackerData.stations,
    storeVisibility: buildStoreVisibilityMap(trackerData.stores),
  };

  assignRecipeVisibility(trackerData, ctx);
  assignItemVisibility(trackerData, ctx);
  for (const [id, questId] of Object.entries(ALMANAC_SECTION_UNLOCK_QUESTS)) {
    const section = lookup(trackerData.almanac, toAlmanacCategoryId(id));
    if (!section) {
      throw new Error(`Missing Almanac section "${id}" for reviewed visibility gate`);
    }
    section.visibility = { questId, type: "questCompleted" };
  }
  assignCosmeticVisibility(trackerData, ctx);
  assignMountVisibility(trackerData, ctx);
  assignAnimalVisibility(trackerData, fiddle);
  assignSpellVisibility(trackerData, ctx);
  assignQuestVisibility(trackerData, cutsceneMap, questChains);
  stripAllAlwaysVisibility(trackerData);
};

/** Hardcoded category visibility gates (see pipeline/README.md, reviewed game facts). */
const extractCategoryVisibility = (): Record<string, VisibilityCondition> => ({
  cooking: { type: "villagerKnown", villagerId: toVillagerId("taliferro") },
  crown: { level: CROWN_QUEST_RENOWN_LEVEL, type: "renownLevel" },
  fetch: ALWAYS_VISIBLE,
  heart: ALWAYS_VISIBLE,
  mission: { type: "villagerKnown", villagerId: toVillagerId("stillwell") },
  story: ALWAYS_VISIBLE,
});

/**
 * Resolves the request board's raw `RequirementExpression` fetch-quest requirements (
 * `questChains.fetch`, already extracted by the caller) into `VisibilityCondition`s via the requirement
 * resolver.
 */
const extractFetchQuestVisibility = (
  fetchRequirements: Record<QuestId, RequirementExpression>,
  cutsceneMap: CutsceneQuestMap,
): Record<QuestId, VisibilityCondition> => {
  const result: Record<QuestId, VisibilityCondition> = {};
  for (const [questId, expression] of Object.entries(fetchRequirements)) {
    result[toQuestId(questId)] = simplifyCondition(resolveToVisibility(expression, cutsceneMap));
  }
  return result;
};

/**
 * Walks `cutscenes.toml` entries for `heart_level_changes` fields, grouping the resulting villager
 * heart-level bumps by the quest that triggers the cutscene (via the cutscene-quest map,
 * passed in by the caller rather than rebuilt here).
 */
const extractHeartLevelChanges = (
  fiddle: ParsedGameData,
  cutsceneMap: CutsceneQuestMap,
): Record<QuestId, { level: number; villagerId: VillagerId }[]> => {
  const cutscenes = getCutsceneRecords(fiddle);
  const result: Record<QuestId, { level: number; villagerId: VillagerId }[]> = {};

  const addHeartBumps = (cutsceneId: string, cutscene: Record<string, unknown>): void => {
    const changes = cutscene.heart_level_changes;
    if (!Array.isArray(changes) || changes.length === 0) {
      return;
    }

    const entry = lookup(cutsceneMap, cutsceneId);
    if (!entry) {
      return;
    }

    const bumps: { level: number; villagerId: VillagerId }[] = [];
    const addBump = (change: Record<string, unknown>): void => {
      const villagerId = change.npc_id;
      const level = change.heart_level;
      if (typeof villagerId !== "string" || typeof level !== "number") {
        return;
      }
      bumps.push({ level, villagerId: toVillagerId(villagerId) });
    };
    for (const change of tablesIn(changes)) {
      addBump(change);
    }
    if (bumps.length === 0) {
      return;
    }

    const existing = result[entry.questId] ?? [];
    result[entry.questId] = [...existing, ...bumps];
  };
  for (const [cutsceneId, cutscene] of tableEntries(cutscenes)) {
    addHeartBumps(cutsceneId, cutscene);
  }

  return result;
};

/**
 * Stamps hardcoded store visibility (see pipeline/README.md, reviewed game facts) directly onto trackerData.stores.
 * Taliferro and Stillwell have no store entry; their gates are handled by `stampVillagerVisibility`.
 */
const stampStoreVisibility = (trackerData: TrackerData): void => {
  for (const [storeId, store] of Object.entries(trackerData.stores)) {
    const questId = STORE_UNLOCK_QUESTS[storeId];
    if (questId) {
      store.visibility = { questId, type: "questCompleted" };
    }
  }
};

/** Stamps hardcoded villager visibility (see pipeline/README.md, reviewed game facts) directly onto trackerData.villagers. */
const stampVillagerVisibility = (trackerData: TrackerData): void => {
  for (const [villagerId, villager] of Object.entries(trackerData.villagers)) {
    const gate = lookup(VILLAGER_GATES, villagerId);
    if (gate) {
      villager.visibility = gate;
    }
  }
};

const acquisitionSourceCondition = (
  source: AcquisitionSource,
  ctx: SourceVisibilityContext,
): VisibilityCondition => {
  switch (source.type) {
    case "animal_product":
    case "artifact_dig":
    case "artifact_replicator":
    case "breed":
    case "bug_catch":
    case "chicken_statue":
    case "crop":
    case "cutscene":
    case "date":
    case "date_inspiration":
    case "date_inspiration_drop":
    case "default":
    case "dive":
    case "donate_item":
    case "engagement":
    case "equipment":
    case "festival_activity":
    case "fish":
    case "fish_trap":
    case "forage":
    case "letter":
    case "lost_and_found":
    case "monster":
    case "monster_feed":
    case "museum_donation":
    case "proposal":
    case "reach_day":
    case "ship_item":
    case "spouseGift":
    case "station":
    case "treasure_chest":
    case "tree":
    case "wedding":
    case "wishing_well": {
      return ALWAYS_VISIBLE;
    }
    case "secret_chest": {
      const questId = SECRET_CHEST_UNLOCK_QUESTS.get(source.locationId);
      if (questId === undefined) {
        throw new Error(`No reviewed secret chest gate for location ${source.locationId}`);
      }
      return { questId, type: "questCompleted" };
    }
    case "recipe": {
      return lookup(ctx.recipes, source.recipeId)?.visibility ?? ALWAYS_VISIBLE;
    }
    case "bait_fish": {
      return { questId: toQuestId("apiaries_and_terrariums"), type: "questCompleted" };
    }
    case "horse_statue": {
      // A perk's own gate is the mount it names, which `assignMountVisibility` resolves.
      return "questId" in source
        ? { questId: source.questId, type: "questAvailable" }
        : ALWAYS_VISIBLE;
    }
    case "festival": {
      return source.storeId === undefined
        ? ALWAYS_VISIBLE
        : storeGateCondition(source.storeId, ctx.storeVisibility);
    }
    case "mine":
    case "mine_fish": {
      const floor = source.biomeId === undefined ? undefined : ctx.biomeFloor(source.biomeId);
      return floor === undefined ? ALWAYS_VISIBLE : { floor, type: "mineFloor" };
    }
    case "mine_floor": {
      return { floor: source.floor, type: "mineFloor" };
    }
    case "mines_chest":
    case "mines_dig_site": {
      const floor = ctx.biomeFloor(source.biomeId);
      const minesCondition: VisibilityCondition =
        floor === undefined ? ALWAYS_VISIBLE : { floor, type: "mineFloor" };
      const perkCondition: VisibilityCondition =
        source.perkId === undefined
          ? ALWAYS_VISIBLE
          : { perkId: source.perkId, type: "perkUnlocked" };
      return andSimplify([minesCondition, perkCondition]);
    }
    case "perk":
    case "perk_drop":
    case "ritual_chamber": {
      return { perkId: source.perkId, type: "perkUnlocked" };
    }
    case "quest": {
      return { questId: source.questId, type: "questCompleted" };
    }
    case "renown": {
      return { level: source.level, type: "renownLevel" };
    }
    case "scroll_bundle": {
      return storeGateCondition(source.storeId, ctx.storeVisibility);
    }
    case "store":
    case "upgrade": {
      return storeGateCondition(source.storeId, ctx.storeVisibility);
    }
  }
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

const assignAnimalVisibility = (trackerData: TrackerData, fiddle: ParsedGameData): void => {
  const ranching = tableAt(fiddle, "ranching");
  const animals = tableAt(ranching, "animals");

  for (const [animalId, animal] of Object.entries(trackerData.animals)) {
    const requirements = tableAt(animals, animalId, "core", "requirements");
    const gated = requirements?.repaired_haydens_farm === true;
    animal.visibility = gated
      ? { questId: HAYDENS_BARN_UNLOCK_QUEST, type: "questCompleted" }
      : ALWAYS_VISIBLE;
  }
};

const assignCosmeticVisibility = (trackerData: TrackerData, ctx: SourceVisibilityContext): void => {
  for (const [, cosmetic] of Object.entries(trackerData.cosmetics)) {
    assignSourcedEntityVisibility(cosmetic, ctx);
  }
};

const assignItemVisibility = (trackerData: TrackerData, ctx: SourceVisibilityContext): void => {
  for (const [, item] of Object.entries(trackerData.items)) {
    assignSourcedEntityVisibility(item, ctx);
  }
};

/** The appearance that is the mount itself, as opposed to a skin for it. */
const isMount = (appearance: SourcedEntity): boolean =>
  appearance.sources.some((source) => source.type === "horse_statue" && "questId" in source);

/**
 * Every other appearance is a skin for the Mistmare, so it stays hidden until the Mistmare itself
 * (the appearance the Horse Statue grants) is revealed, whatever its own source says.
 */
const assignMountVisibility = (trackerData: TrackerData, ctx: SourceVisibilityContext): void => {
  const appearances = Object.values(trackerData.mount.appearances);
  for (const appearance of appearances) {
    assignSourcedEntityVisibility(appearance, ctx);
  }
  const mountGate = orSimplify(
    appearances
      .filter((appearance) => isMount(appearance))
      .map((appearance) => appearance.visibility ?? ALWAYS_VISIBLE),
  );
  const petAppearances = appearances.filter((appearance) => !isMount(appearance));
  for (const appearance of petAppearances) {
    appearance.visibility = andSimplify([appearance.visibility ?? ALWAYS_VISIBLE, mountGate]);
  }
  // The Horse Statue sells a perk only to a player who has the mount its source names.
  for (const perk of Object.values(trackerData.mount.perks)) {
    assignSourcedEntityVisibility(perk, ctx);
    const mountGates = perk.sources.flatMap((source) =>
      source.type === "horse_statue" && "mountAppearanceId" in source
        ? [
            lookup(trackerData.mount.appearances, source.mountAppearanceId)?.visibility ??
              ALWAYS_VISIBLE,
          ]
        : [],
    );
    perk.visibility = andSimplify([perk.visibility ?? ALWAYS_VISIBLE, ...mountGates]);
  }
};

const assignOrderedChain = (
  questGroup: Record<QuestId, { visibility?: VisibilityCondition }> | undefined,
  order: QuestId[],
  baseCondition: VisibilityCondition,
): void => {
  if (!questGroup) {
    return;
  }
  const gateQuest = (index: number, questId: QuestId): void => {
    const quest = lookup(questGroup, questId);
    if (!quest) {
      return;
    }
    quest.visibility =
      index === 0
        ? baseCondition
        : andSimplify([baseCondition, { questId: order[index - 1], type: "questCompleted" }]);
  };
  for (const [index, questId] of order.entries()) {
    gateQuest(index, questId);
  }
};

const assignQuestVisibility = (
  trackerData: TrackerData,
  cutsceneMap: CutsceneQuestMap,
  chains: QuestChainData,
): void => {
  const categoryVisibility = extractCategoryVisibility();

  for (const [questId, quest] of Object.entries(trackerData.quests.story)) {
    const prerequisites = lookup(chains.story, toQuestId(questId))?.prerequisites ?? [];
    const conditions: VisibilityCondition[] = prerequisites.map((prereq) => ({
      questId: prereq,
      type: "questCompleted",
    }));
    if (quest.townRankLevel !== undefined) {
      const targetIndex = trackerData.renown.townRanks.findIndex(
        (rank) => rank.levels.start === quest.townRankLevel,
      );
      const previousRank =
        targetIndex > 0 ? trackerData.renown.townRanks[targetIndex - 1] : undefined;
      if (!previousRank) {
        throw new Error(`Town rank quest "${questId}" has no preceding town rank`);
      }
      conditions.push({ level: previousRank.levels.start, type: "renownLevel" });
    }
    quest.visibility = andSimplify(conditions);
  }

  for (const [villagerId, entries] of Object.entries(chains.heart)) {
    const gateHeartQuest = (entry: {
      heartLevel: number;
      prerequisiteQuest?: QuestId | undefined;
      questId: QuestId;
    }): void => {
      const quest = lookup(trackerData.quests.heart, entry.questId);
      if (!quest) {
        return;
      }
      quest.heartLevel = entry.heartLevel;
      const conditions: VisibilityCondition[] = [
        { type: "villagerKnown", villagerId: toVillagerId(villagerId) },
        { level: entry.heartLevel, type: "heartLevel", villagerId: toVillagerId(villagerId) },
      ];
      if (entry.prerequisiteQuest !== undefined) {
        conditions.push({ questId: entry.prerequisiteQuest, type: "questCompleted" });
      }
      quest.visibility = andSimplify(conditions);
    };
    for (const entry of entries) {
      gateHeartQuest(entry);
    }
  }

  const fetchVisibility = extractFetchQuestVisibility(chains.fetch, cutsceneMap);
  for (const [questId, quest] of Object.entries(trackerData.quests.fetch)) {
    quest.visibility = fetchVisibility[toQuestId(questId)] ?? ALWAYS_VISIBLE;
  }

  assignOrderedChain(trackerData.quests.crown, chains.crown, categoryVisibility.crown);
  assignOrderedChain(trackerData.quests.mission, chains.mission, categoryVisibility.mission);
  assignOrderedChain(trackerData.quests.cooking, chains.cooking, categoryVisibility.cooking);
};

const assignRecipeVisibility = (trackerData: TrackerData, ctx: SourceVisibilityContext): void => {
  for (const recipe of Object.values(trackerData.recipes)) {
    assignSourcedEntityVisibility(recipe, ctx);
    if (ctx.stations[recipe.stationId]?.unlockQuestId !== undefined) {
      recipe.visibility = andSimplify([
        recipe.visibility ?? ALWAYS_VISIBLE,
        { stationId: recipe.stationId, type: "station" },
      ]);
    }
  }
};

const acquisitionSourceConditions = (
  source: AcquisitionSource,
  ctx: SourceVisibilityContext,
): { entity: VisibilityCondition; source: VisibilityCondition } => {
  const entity = acquisitionSourceCondition(source, ctx);

  switch (source.type) {
    case "animal_product":
    case "artifact_dig":
    case "artifact_replicator":
    case "bait_fish":
    case "breed":
    case "bug_catch":
    case "chicken_statue":
    case "crop":
    case "cutscene":
    case "date":
    case "date_inspiration":
    case "date_inspiration_drop":
    case "default":
    case "dive":
    case "donate_item":
    case "engagement":
    case "equipment":
    case "festival":
    case "festival_activity":
    case "fish":
    case "fish_trap":
    case "forage":
    case "letter":
    case "lost_and_found":
    case "mine":
    case "mine_fish":
    case "monster":
    case "monster_feed":
    case "museum_donation":
    case "perk_drop":
    case "proposal":
    case "reach_day":
    case "renown":
    case "ritual_chamber":
    case "ship_item":
    case "spouseGift":
    case "station":
    case "treasure_chest":
    case "tree":
    case "upgrade":
    case "wedding":
    case "wishing_well": {
      return { entity, source: ALWAYS_VISIBLE };
    }
    case "mine_floor":
    case "recipe":
    case "secret_chest": {
      return { entity, source: entity };
    }
    case "mines_chest":
    case "mines_dig_site": {
      const floor = ctx.biomeFloor(source.biomeId);
      const minesCondition: VisibilityCondition =
        floor === undefined ? ALWAYS_VISIBLE : { floor, type: "mineFloor" };
      return {
        entity,
        source: minesCondition,
      };
    }
    case "perk": {
      const perk = lookup(ctx.perks, source.perkId);
      const level = perk ? ctx.perkTierLevels[perk.tier - 1] : undefined;
      return {
        entity,
        source:
          perk && level !== undefined
            ? { level, skillId: perk.skillId, type: "skillLevel" }
            : ALWAYS_VISIBLE,
      };
    }
    case "horse_statue": {
      return {
        entity,
        source:
          "questId" in source
            ? { questId: source.questId, type: "questAvailable" }
            : ALWAYS_VISIBLE,
      };
    }
    case "quest": {
      return {
        entity,
        source: { questId: source.questId, type: "questAvailable" },
      };
    }

    case "scroll_bundle":
    case "store": {
      const storeGate = storeGateCondition(source.storeId, ctx.storeVisibility);
      const stockGate = source.stockGate ?? ALWAYS_VISIBLE;
      return {
        entity: andSimplify([entity, stockGate]),
        source: andSimplify([toAvailableVisibility(storeGate), toAvailableVisibility(stockGate)]),
      };
    }
  }
};

const assignSourcedEntityVisibility = (
  entity: SourcedEntity,
  ctx: SourceVisibilityContext,
): void => {
  const computed = mapNonEmpty(entity.sources, (source) => ({
    conditions: computeSourceConditions(source, ctx),
    source,
  }));

  entity.sources = mapNonEmpty(computed, ({ conditions, source }) => {
    const { stockGate: _stockGate, ...publicSource } = source as AcquisitionSource;
    return { ...publicSource, visibility: conditions.source };
  });
  entity.visibility = orSimplify(computed.map(({ conditions }) => conditions.entity));
};

const assignSpellVisibility = (trackerData: TrackerData, ctx: SourceVisibilityContext): void => {
  const setSpellSource = (
    spellId: string,
    spell: TrackerData["mines"]["spells"][SpellId],
  ): void => {
    const floor = lookup(SPELL_MINE_FLOORS, spellId);
    if (floor !== undefined) {
      const source: AcquisitionSource = { floor, type: "mine_floor" };
      const conditions = computeSourceConditions(source, ctx);
      spell.sources = [{ ...source, visibility: conditions.source }];
      spell.visibility = conditions.entity;
      return;
    }

    const questId = SPELL_SOURCES[spellId];
    if (questId) {
      spell.visibility = { questId, type: "questCompleted" };
      spell.sources = [{ questId, questType: "story", trigger: "completion", type: "quest" }];
    }
  };
  for (const [spellId, spell] of Object.entries(trackerData.mines.spells)) {
    setSpellSource(spellId, spell);
  }
};

const buildFlatPerks = (skills: TrackerData["skills"]): Record<string, FlatPerkInfo> => {
  const result: Record<string, FlatPerkInfo> = {};
  for (const [skillId, skill] of Object.entries(skills)) {
    for (const [tierIdx, tier] of skill.perkTiers.entries()) {
      for (const perkId of Object.keys(tier)) {
        result[perkId] = { skillId: toSkillId(skillId), tier: tierIdx + 1 };
      }
    }
  }
  return result;
};

const buildStoreVisibilityMap = (
  stores: TrackerData["stores"],
): Record<StoreId, VisibilityCondition> => {
  const result: Record<StoreId, VisibilityCondition> = {};
  for (const [storeId, store] of Object.entries(stores)) {
    if (store.visibility) {
      result[toStoreId(storeId)] = store.visibility;
    }
  }
  return result;
};

const computeSourceConditions = (
  source: AcquisitionSource,
  ctx: SourceVisibilityContext,
): { entity: VisibilityCondition; source: VisibilityCondition } => {
  const variant = acquisitionSourceConditions(source, ctx);
  const availabilityEntity = availabilityToVisibility(
    "availability" in source ? source.availability : undefined,
  );
  const availabilitySource = toAvailableVisibility(availabilityEntity);

  return {
    entity: andSimplify([variant.entity, availabilityEntity]),
    source: andSimplify([variant.source, availabilitySource]),
  };
};

const isAlwaysVisible = (visibility: undefined | VisibilityCondition): boolean =>
  visibility === undefined || visibility.type === "always";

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

const stripAllAlwaysVisibility = (trackerData: TrackerData): void => {
  for (const item of Object.values(trackerData.items)) {
    if (isAlwaysVisible(item.visibility)) {
      delete item.visibility;
    }
  }
  for (const recipe of Object.values(trackerData.recipes)) {
    if (isAlwaysVisible(recipe.visibility)) {
      delete recipe.visibility;
    }
  }
  for (const cosmetic of Object.values(trackerData.cosmetics)) {
    if (isAlwaysVisible(cosmetic.visibility)) {
      delete cosmetic.visibility;
    }
  }
  for (const animal of Object.values(trackerData.animals)) {
    if (isAlwaysVisible(animal.visibility)) {
      delete animal.visibility;
    }
  }
  for (const spell of Object.values(trackerData.mines.spells)) {
    if (isAlwaysVisible(spell.visibility)) {
      delete spell.visibility;
    }
  }
  for (const questType of Object.values(trackerData.quests)) {
    for (const quest of Object.values(questType)) {
      if (isAlwaysVisible(quest.visibility)) {
        delete quest.visibility;
      }
    }
  }
  for (const villager of Object.values(trackerData.villagers)) {
    if (isAlwaysVisible(villager.visibility)) {
      delete villager.visibility;
    }
  }
  for (const store of Object.values(trackerData.stores)) {
    if (isAlwaysVisible(store.visibility)) {
      delete store.visibility;
    }
  }

  for (const entity of [
    ...Object.values(trackerData.items),
    ...Object.values(trackerData.recipes),
    ...Object.values(trackerData.cosmetics),
  ]) {
    for (const source of entity.sources) {
      if ("visibility" in source && isAlwaysVisible(source.visibility)) {
        delete source.visibility;
      }
    }
  }

  const filtered: Partial<Record<string, VisibilityCondition>> = {};
  for (const [key, vis] of Object.entries(trackerData.categoryVisibility)) {
    if (!isAlwaysVisible(vis)) {
      filtered[key] = vis;
    }
  }
  trackerData.categoryVisibility = filtered;
};

export {
  assignEntityVisibility,
  CROWN_QUEST_RENOWN_LEVEL,
  extractCategoryVisibility,
  extractFetchQuestVisibility,
  extractHeartLevelChanges,
  stampStoreVisibility,
  stampVillagerVisibility,
};
