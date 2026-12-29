import type { SourcedEntity, SpellId, StoreId, TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { lookup, mapNonEmpty } from "#lib/utils/record.js";

import type { PipelineSource as AcquisitionSource } from "../acquisition/pipeline-source.js";
import { tableAt } from "../data-shapes.js";
import { toAlmanacCategoryId, toSkillId, toStoreId } from "../ids.js";
import {
  ALMANAC_SECTION_UNLOCK_QUESTS,
  HAYDENS_BARN_GATE,
  SPELL_MINE_FLOORS,
  SPELL_SOURCES,
  STORE_UNLOCK_QUESTS,
  VILLAGER_GATES,
} from "../overrides/game-facts.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import type { EditableTrackerData } from "./editable-tracker-data.js";
import type { QuestVisibilityInputs } from "./quest-visibility.js";
import { assignQuestVisibility } from "./quest-visibility.js";
import { computeSourceConditions } from "./source-gates.js";
import type { FlatPerkInfo, SourceVisibilityContext } from "./source-visibility.js";
import { andSimplify, orSimplify } from "./source-visibility.js";
import { stripAllAlwaysVisibility } from "./strip-visibility.js";
import { ALWAYS_VISIBLE } from "./visibility-condition.js";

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

const assignAlmanacVisibility = (trackerData: EditableTrackerData): void => {
  for (const [id, questId] of Object.entries(ALMANAC_SECTION_UNLOCK_QUESTS)) {
    const section = lookup(trackerData.almanac, toAlmanacCategoryId(id));
    if (!section) {
      throw new Error(`Missing Almanac section "${id}" for reviewed visibility gate`);
    }
    section.visibility = { questId, type: "questCompleted" };
  }
};

const assignEntityVisibility = (
  trackerData: EditableTrackerData,
  fiddle: ParsedGameData,
  { cutsceneMap, questChains }: QuestVisibilityInputs,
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
  assignAlmanacVisibility(trackerData);
  assignCosmeticVisibility(trackerData, ctx);
  assignMountVisibility(trackerData, ctx);
  assignAnimalVisibility(trackerData, fiddle);
  assignSpellVisibility(trackerData, ctx);
  assignQuestVisibility(trackerData, cutsceneMap, questChains);
  stripAllAlwaysVisibility(trackerData);
};

/**
 * Stamps hardcoded store visibility (see pipeline/README.md, reviewed game facts) directly onto trackerData.stores.
 * Taliferro and Stillwell have no store entry; their gates are handled by `stampVillagerVisibility`.
 */
const stampStoreVisibility = (trackerData: EditableTrackerData): void => {
  for (const [storeId, store] of Object.entries(trackerData.stores)) {
    const questId = STORE_UNLOCK_QUESTS[storeId];
    if (questId) {
      store.visibility = { questId, type: "questCompleted" };
    }
  }
};

/** Stamps hardcoded villager visibility (see pipeline/README.md, reviewed game facts) directly onto trackerData.villagers. */
const stampVillagerVisibility = (trackerData: EditableTrackerData): void => {
  for (const [villagerId, villager] of Object.entries(trackerData.villagers)) {
    const gate = lookup(VILLAGER_GATES, villagerId);
    if (gate) {
      villager.visibility = gate;
    }
  }
};

const assignAnimalVisibility = (trackerData: EditableTrackerData, fiddle: ParsedGameData): void => {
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

const assignCosmeticVisibility = (
  trackerData: EditableTrackerData,
  ctx: SourceVisibilityContext,
): void => {
  for (const [, cosmetic] of Object.entries(trackerData.cosmetics)) {
    assignSourcedEntityVisibility(cosmetic, ctx);
  }
};

const assignItemVisibility = (
  trackerData: EditableTrackerData,
  ctx: SourceVisibilityContext,
): void => {
  for (const [, item] of Object.entries(trackerData.items)) {
    assignSourcedEntityVisibility(item, ctx);
  }
};

/** The appearance that is the mount itself, as opposed to a skin for it. */
const isMount = (appearance: SourcedEntity): boolean =>
  appearance.sources.some((source) => source.type === "horse_statue" && "questId" in source);

const assignMountPerkVisibility = (
  trackerData: EditableTrackerData,
  ctx: SourceVisibilityContext,
): void => {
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

const assignMountAppearanceVisibility = (
  appearances: readonly Stateful<SourcedEntity>[],
  ctx: SourceVisibilityContext,
): void => {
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
};

/**
 * Every other appearance is a skin for the Mistmare, so it stays hidden until the Mistmare itself
 * (the appearance the Horse Statue grants) is revealed, whatever its own source says.
 */
const assignMountVisibility = (
  trackerData: EditableTrackerData,
  ctx: SourceVisibilityContext,
): void => {
  const appearances = Object.values(trackerData.mount.appearances);
  assignMountAppearanceVisibility(appearances, ctx);
  assignMountPerkVisibility(trackerData, ctx);
};

const assignRecipeVisibility = (
  trackerData: EditableTrackerData,
  ctx: SourceVisibilityContext,
): void => {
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

const assignSourcedEntityVisibility = (
  entity: Stateful<SourcedEntity>,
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

const applyMineFloorSpellGate = (
  spellId: string,
  spell: Stateful<TrackerData["mines"]["spells"][SpellId]>,
  ctx: SourceVisibilityContext,
): boolean => {
  const floor = lookup(SPELL_MINE_FLOORS, spellId);
  if (floor !== undefined) {
    const source: AcquisitionSource = { floor, type: "mine_floor" };
    const conditions = computeSourceConditions(source, ctx);
    spell.sources = [{ ...source, visibility: conditions.source }];
    spell.visibility = conditions.entity;
    return true;
  }
  return false;
};

const assignSpellVisibility = (
  trackerData: EditableTrackerData,
  ctx: SourceVisibilityContext,
): void => {
  const setSpellSource = (
    spellId: string,
    spell: Stateful<TrackerData["mines"]["spells"][SpellId]>,
  ): void => {
    if (applyMineFloorSpellGate(spellId, spell, ctx)) {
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

export { assignEntityVisibility, stampStoreVisibility, stampVillagerVisibility };
