import { entriesFromRecord, entriesToRecord } from "./entry.js";

import type { LocationId, Source } from "#lib/types/acquisition.js";
import type {
  MinesBiomeId,
  QuestId,
  Season,
  StoreId,
  StoreUpgradeAction,
} from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

export const STORE_UNLOCK_QUESTS_ENTRIES = entriesFromRecord<QuestId>(
  {
    darcy: "repair_the_bridge" as QuestId,
    louis: "repair_the_bridge" as QuestId,
    merri: "repair_the_bridge" as QuestId,
    vera: "repair_the_bridge" as QuestId,
    wheedle: "upgrade_the_saturday_market" as QuestId,
    zorel: "upgrade_the_saturday_market_plaza" as QuestId,
  },
  "stores.toml merchant entries; story repair quests in quests/story_quests.toml",
  "Merchant unlock edges are runtime-only",
);
export const STORE_UNLOCK_QUESTS = entriesToRecord(STORE_UNLOCK_QUESTS_ENTRIES);

export const VILLAGER_GATES_ENTRIES = entriesFromRecord<VisibilityCondition>(
  {
    caldarus: { questId: "breaking_the_fire_seal" as QuestId, type: "questCompleted" },
    darcy: { questId: "repair_the_bridge" as QuestId, type: "questCompleted" },
    louis: { questId: "repair_the_bridge" as QuestId, type: "questCompleted" },
    merri: { questId: "repair_the_bridge" as QuestId, type: "questCompleted" },
    seridia: { questId: "breaking_the_final_seal" as QuestId, type: "questCompleted" },
    stillwell: {
      questId: "upgrade_the_saturday_market_plaza" as QuestId,
      type: "questCompleted",
    },
    taliferro: { questId: "upgrade_the_saturday_market" as QuestId, type: "questCompleted" },
    vera: { questId: "repair_the_bridge" as QuestId, type: "questCompleted" },
    wheedle: { questId: "upgrade_the_saturday_market" as QuestId, type: "questCompleted" },
    zorel: {
      questId: "upgrade_the_saturday_market_plaza" as QuestId,
      type: "questCompleted",
    },
  },
  "npcs.toml and story quests for bridge, market, and seal progression",
  "Villager introductions are not encoded as NPC requirements",
);
export const VILLAGER_GATES = entriesToRecord(VILLAGER_GATES_ENTRIES);

export const ALMANAC_SECTION_UNLOCK_QUESTS: Record<string, QuestId> = {
  // The met_npc requirement in quests/story_quests.toml checks both Stillwell and Zorel.
  song_crystal: "meet_the_new_vendors" as QuestId,
};

export const SECRET_CHEST_UNLOCK_QUESTS = new Map<string, QuestId>([
  // `world_mod.toml`: the tower door opens in repair_the_bell_tower_pt_2.
  ["bell_tower_f2", "repair_the_bell_tower" as QuestId],
  // `obj_beach_secret_build_mod_obj.gml`: Fire Breath opens the Beach Cave.
  ["beach_secret", "breaking_the_fire_seal" as QuestId],
]);

export const SPELL_SOURCES_ENTRIES = entriesFromRecord<QuestId>(
  {
    fire_breath: "breaking_the_fire_seal" as QuestId,
    growth: "the_earth_tablet" as QuestId,
    sacred_light: "find_the_magic_key" as QuestId,
    summon_rain: "the_water_tablet" as QuestId,
  },
  "spells.toml; post-seal cutscenes spell_to_unlock; story quest seal chain",
  "Post-seal cutscenes lack direct quest links",
);
export const SPELL_SOURCES = entriesToRecord(SPELL_SOURCES_ENTRIES);

export const SPELL_MINE_FLOORS_ENTRIES = entriesFromRecord<number>(
  {
    full_restore: 10,
  },
  "fiddle.cutscenes.full_restore requirements.reached_mines_level",
  "Full Restore is represented by its Mines floor requirement, not a cutscene source",
);
export const SPELL_MINE_FLOORS = entriesToRecord(SPELL_MINE_FLOORS_ENTRIES);

export const STORY_PREREQUISITE_OVERRIDES_ENTRIES = entriesFromRecord<QuestId[]>(
  {
    ["breaking_the_final_seal" as QuestId]: ["the_dragonsworn_tablet" as QuestId],
    ["breaking_the_fire_seal" as QuestId]: ["the_fire_tablet" as QuestId],
    ["breaking_the_ruins_seal" as QuestId]: ["creating_the_void_mass" as QuestId],
    ["creating_the_void_mass" as QuestId]: ["find_the_magic_key" as QuestId],
    ["delivering_the_sealing_scroll" as QuestId]: ["procuring_the_sealing_scroll" as QuestId],
    ["find_the_magic_key" as QuestId]: ["breaking_the_fire_seal" as QuestId],
    ["the_dragonsworn_tablet" as QuestId]: ["breaking_the_ruins_seal" as QuestId],
  },
  "quests/story_quests.toml; letters.toml and cutscenes reviewed for quest triggers",
  "Runtime quest starts omit completed_quest prerequisite edges",
);
export const STORY_PREREQUISITE_OVERRIDES = entriesToRecord(STORY_PREREQUISITE_OVERRIDES_ENTRIES);

export const KNOWN_STORES_ENTRIES = entriesFromRecord<true>(
  {
    balor: true,
    blacksmith: true,
    carpenter: true,
    darcy: true,
    elsie_spring_festival: true,
    general: true,
    hayden: true,
    inn: true,
    louis: true,
    maple_spring_festival: true,
    merri: true,
    nora_souvenir_stall: true,
    terithia: true,
    valens_clinic: true,
    vera: true,
    wheedle: true,
    zorel: true,
  },
  "stores.toml store names",
  "A new store throws so its English article (`en-grammar.ts`) and upgrade action get reviewed",
);
export const KNOWN_STORES = entriesToRecord(KNOWN_STORES_ENTRIES);

export const UPGRADE_ACTIONS_ENTRIES = entriesFromRecord<StoreUpgradeAction>(
  {
    general: "repair",
  },
  "stores.toml general upgrades and repair_general_store story quest",
  "General store action is a repair rather than a generic upgrade",
);
export const UPGRADE_ACTIONS = entriesToRecord(UPGRADE_ACTIONS_ENTRIES);

export const MINE_SUBCAT_TO_BIOME_ENTRIES = entriesFromRecord(
  {
    deep_earth: "deep_earth" as MinesBiomeId,
    lava_caves: "lava_caves" as MinesBiomeId,
    ruins: "ancient_ruins" as MinesBiomeId,
    tide_caverns: "tide_caverns" as MinesBiomeId,
    upper_mines: "upper_mines" as MinesBiomeId,
  },
  "items/mines category names and dungeons.toml biome names",
  "The ruins category uses the Ancient Ruins biome identifier",
);
export const MINE_SUBCAT_TO_BIOME = entriesToRecord(MINE_SUBCAT_TO_BIOME_ENTRIES);

export const MINE_SEAL_FLOORS_ENTRIES = entriesFromRecord(
  { earth: 40, final: 100, fire: 60, priestess: 90, ruins: 80, water: 20 },
  "seals.toml names; floors in the visual_index switch of enter_dungeon.gml",
  "Seal rooms are placed by floor in GML, and seals.toml doesn't record a floor",
);
export const MINE_SEAL_FLOORS = entriesToRecord(MINE_SEAL_FLOORS_ENTRIES);
/** The Void Seal is a side room behind the Ruins Seal's portal, so no floor waits on it directly. */
export const SEALS_OFF_THE_FLOORS: ReadonlySet<string> = new Set(["void"]);

export const ANIMAL_FEEDING_REWARD_ENTRIES = entriesFromRecord(
  { animal_currency: true },
  "Shiny Bead description in items/other/ranching.toml; feeding in obj_player_animal.gml and obj_pet.gml",
  "Farm animals and pets give Shiny Beads when fed, outside their production tables",
);
export const ANIMAL_FEEDING_REWARDS = entriesToRecord(ANIMAL_FEEDING_REWARD_ENTRIES);

export const PERK_BY_SUBCATEGORY_ENTRIES = entriesFromRecord(
  {
    faux_plant_set: "ornamental",
    void_set: "void_crafting",
  },
  "skills.toml ornamental and void_crafting perks; item furniture set categories",
  "Recipe unlock rewards omit set-to-perk acquisition edges",
);
export const PERK_BY_SUBCATEGORY = entriesToRecord(PERK_BY_SUBCATEGORY_ENTRIES);

export const PERK_BY_ITEM_ID_ENTRIES = entriesFromRecord(
  {
    big_bell: "the_bell_tolls",
    essence_stone_giant: "magic_design",
    ocarina_sprite_statue: "the_bell_tolls",
    water_sprite_statue_large_v1: "big_water_sprites",
  },
  "skills.toml magic_design, the_bell_tolls, and big_water_sprites perks; corresponding item recipes",
  "Recipe acquisition edges are runtime-only",
);
export const PERK_BY_ITEM_ID = entriesToRecord(PERK_BY_ITEM_ID_ENTRIES);

export const EXCEPTIONS_ENTRIES = entriesFromRecord<Source>(
  {
    engagement_ring: { type: "engagement" },
    farm_bridge: {
      storeId: "carpenter" as StoreId,
      type: "upgrade",
      upgradeId: "farm_bridge",
    },
    kitchen_salt_and_pepper_shakers: { type: "default" },
    stairs: { storeId: "carpenter" as StoreId, type: "upgrade", upgradeId: "stairs" },
    water_sprite_statue_v1: { locationId: "beach_secret" as LocationId, type: "secret_chest" },
  },
  "items furniture recipes; engagement, carpenter upgrades, and Beach Cave chest runtime rewards",
  "Recipe acquisition path is not represented by a native reward array",
);
export const EXCEPTIONS = entriesToRecord(EXCEPTIONS_ENTRIES);

export const FESTIVAL_SEASON_MAP_ENTRIES = entriesFromRecord<Season>(
  {
    fall: "fall",
    harvest: "fall",
    spring: "spring",
    summer: "summer",
    winter: "winter",
  },
  "festivals.toml festival IDs and their native calendar seasons",
  "Harvest festival ID is an alias for fall season",
);
export const FESTIVAL_SEASON_MAP = entriesToRecord(FESTIVAL_SEASON_MAP_ENTRIES);

/**
 * Crown requests unlock at Iron Star (renown level 40); see
 * issue 638 (private beta). Early Access gated them at level 50, which is
 * why older community docs say Sapphire Star. The post-unlock cooldown is deliberately not modeled.
 */
export const CROWN_QUEST_GATE = {
  evidence:
    "gml Ari.gml starts crown_cooldown at renown_to_level >= 40; letters.toml crown_requests_unlocked names Iron Star",
  id: "crown_quests",
  reason: "The level threshold lives in GML, not in any fiddle field",
  value: 40,
};
export const HAYDENS_BARN_GATE = {
  evidence: "animals.toml unlock conditions and Hayden barn repair story quest",
  id: "repair_haydens_barn",
  reason: "Animal unlock predicate needs a quest projection",
  value: "repair_haydens_barn" as QuestId,
};
export const DRAGON_FORGE_RULE = {
  evidence: "items/armor dragon_forged recipes and blacksmithing tag; dragon forge runtime station",
  id: "dragon_forged_",
  reason: "Blacksmithing tag alone does not distinguish the dragon forge",
  value: "dragon_forge" as const,
};
export function isDragonForgedItem(id: string): boolean {
  return id.startsWith(DRAGON_FORGE_RULE.id);
}
export function isPregnancyQuest(id: string): boolean {
  return id.endsWith("_pregnancy_request");
}

export const CUTSCENE_QUEST_ENTRIES = entriesFromRecord(
  {
    destroy_vines_eastern_road: {
      phase: "completed" as const,
      questId: "breaking_the_fire_seal" as QuestId,
    },
  },
  "cutscenes.toml post-seal scenes and story quest seal progression",
  "Runtime post-seal cutscenes omit direct quest_to_progress links and seals.toml entries",
);
export const CUTSCENE_QUESTS = entriesToRecord(CUTSCENE_QUEST_ENTRIES);

/** How the game grants a mount appearance: the Horse Statue purchase, or cracking the Big Egg. */
export type MountAppearanceUnlock = "big_egg" | "horse_statue";

// Wiki: https://fieldsofmistria.wiki.gg/wiki/Horse_Statue & https://fieldsofmistria.wiki.gg/wiki/Big_Egg
// ranching/animals/horse.toml marks these variants `acquirable = false`; nothing in data says how
// the player gets them. `obj_horse_statue.gml` grants the Mistmare itself, and `AriFsm.gml`'s
// `ItemUse.CrackEgg` unlocks both chicken appearances when the player opens the Big Egg.
export const MOUNT_APPEARANCE_UNLOCK_ENTRIES = entriesFromRecord<MountAppearanceUnlock>(
  {
    giant_chicken_gold: "big_egg",
    giant_chicken_white: "big_egg",
    mistmare: "horse_statue",
  },
  'gml obj_horse_statue.gml create_default_mount("mistmare"); AriFsm.gml ItemUse.CrackEgg',
  "Mount appearance unlocks are runtime-only",
);
export const MOUNT_APPEARANCE_UNLOCKS = entriesToRecord(MOUNT_APPEARANCE_UNLOCK_ENTRIES);

/** `obj_horse_statue.gml` charges this much essence (`ARI.modify_essence(-100)`) for the Mistmare. */
export const HORSE_STATUE_ESSENCE_COST = 100;
