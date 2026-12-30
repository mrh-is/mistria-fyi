import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import type { CosmeticId, DateId, ItemId } from "#lib/types/tracker-data.js";

import {
  toActivityId,
  toCosmeticId,
  toDateId,
  toFestivalId,
  toItemId,
  toLocationId,
  toMinesBiomeId,
  toMonsterId,
  toPerkId,
  toQuestId,
  toStationId,
  toStoreId,
  toVillagerId,
} from "../ids.js";
import type { ReviewedEntry } from "./entry.js";

/** The GML drops a date inspiration item once any date is unlocked, until its own date is. */
const dateDropWindow = (dateId: DateId): AvailabilityCondition => ({
  conditions: [
    { type: "dateUnlocked" },
    { condition: { dateId, type: "dateUnlocked" }, type: "not" },
  ],
  type: "all",
});

// Wiki: https://fieldsofmistria.wiki.gg/wiki/Void_Cake
// Void Cake is a conditional dialogue reward in "The Dragonsworn Tablet" quest. The player
// receives it by repeatedly refusing to raise friendship with Eiland when speaking to the Priestess.
// No native data table encodes this acquisition path.
const getItemOverrides = (wishingWellCost: number): Partial<Record<ItemId, Source[]>> => ({
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Big_Egg
  // The Chicken Statue awards one Big Egg after the player has bred at least one Chicken of every
  // tier. The item and its soulbind flag are native, but this one-time unlock is runtime-only.
  [toItemId("big_egg")]: [
    { type: "chicken_statue" as const, unlockCondition: "breed_all_chicken_tiers" as const },
  ],
  [toItemId("dragon_mosaic_flooring")]: [{ cost: wishingWellCost, type: "wishing_well" as const }],

  // --- Dragon set furniture: Wishing well (commented out in wishing_well.toml) ---
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Wishing_Well
  // These two dragon set items are tagged dragon_wishing_well_set but are commented out in
  // wishing_well.toml's large_roll. The tag is evidence of intended acquisition path; the
  // items are present in the almanac and have full descriptions.
  [toItemId("dragon_relief_wallpaper")]: [{ cost: wishingWellCost, type: "wishing_well" as const }],
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Void_Cake
  // Void Cake is a conditional dialogue reward in "The Dragonsworn Tablet" quest. The player
  // receives it by repeatedly refusing to raise friendship with Eiland when speaking to the
  // Priestess. No native data table encodes this acquisition path.
  [toItemId("void_cake")]: [
    {
      questId: toQuestId("the_dragonsworn_tablet"),
      trigger: "dialogue_choice" as const,
      type: "quest" as const,
    },
  ],

  // --- Pirate set furniture: Wishing well rewards ---
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Wishing_Well
  // The pirate set items are obtainable from the Wishing Well. The native data only stores
  // price configuration; the reward pool is not encoded in the static game data.
  ...Object.fromEntries(
    [
      "pirate_wall_flag_v1",
      "pirate_wall_flag_v2",
      "pirate_ship_in_a_bottle_v1",
      "pirate_ship_in_a_bottle_v2",
      "pirate_counterfeit_gold_pile_v1",
      "pirate_counterfeit_gold_pile_v2",
      "pirate_anchor_v1",
      "pirate_anchor_v2",
      "pirate_nautical_compass_v1",
      "pirate_nautical_compass_v2",
      "mournful_clown_painting",
    ].map((id) => [toItemId(id), [{ cost: wishingWellCost, type: "wishing_well" as const }]]),
  ),

  // --- Dingy set furniture: Lost and Found chest ---
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Lost_and_Found
  // The dingy set furniture items appear in the Lost and Found chest after completing the
  // "Lost and Found" story quest. The chest refills weekly; these items are not encoded as
  // rewards in any native data table.
  ...Object.fromEntries(
    [
      "dingy_flooring_v1",
      "dingy_flooring_v2",
      "dingy_wallpaper_v1",
      "dingy_wallpaper_v2",
      "dingy_rug_v1",
      "dingy_rug_v2",
      "dingy_table_v1",
      "dingy_table_v2",
      "dingy_chair_v1",
      "dingy_chair_v2",
      "dingy_couch_v1",
      "dingy_couch_v2",
      "dingy_window_v1",
      "dingy_window_v2",
      "dingy_string_lights_v1",
      "dingy_string_lights_v2",
      "dingy_broken_plate_v1",
      "dingy_broken_plate_v2",
      "dingy_broken_bottle_v1",
      "dingy_broken_bottle_v2",
      "dingy_chipped_cup_v1",
      "dingy_chipped_cup_v2",
      "dingy_pile_of_newspapers_v1",
      "dingy_pile_of_newspapers_v2",
      "dingy_pile_of_laundry_v1",
      "dingy_pile_of_laundry_v2",
      "dingy_garbage_bag_v1",
      "dingy_garbage_bag_v2",
      "dingy_mouse_hole_v1",
      "dingy_mouse_hole_v2",
    ].map((id) => [
      toItemId(id),
      [
        {
          type: "lost_and_found" as const,
          visibility: {
            questId: toQuestId("lost_and_found"),
            type: "questCompleted" as const,
          },
        },
      ],
    ]),
  ),

  // --- Station products: Apiary & Terrarium outputs ---
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Apiary
  // Honey variants are produced by apiaries with different bee populations. The native data
  // defines the apiary as a craftable object but does not encode station→product mappings.
  ...Object.fromEntries(
    ["honeycomb", "honey_premium", "honey_deluxe", "honey_legendary"].map((id) => [
      toItemId(id),
      [{ stationId: toStationId("apiary"), type: "station" as const }],
    ]),
  ),
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Terrarium
  // Bug pheromones and fish bait are produced by terrariums. Same encoding gap as apiaries.
  ...Object.fromEntries(
    [
      "bug_pheromone_common",
      "bug_pheromone_uncommon",
      "bug_pheromone_rare",
      "bug_pheromone_legendary",
      "fish_bait_common",
      "fish_bait_uncommon",
      "fish_bait_rare",
    ].map((id) => [
      toItemId(id),
      [{ stationId: toStationId("terrarium"), type: "station" as const }],
    ]),
  ),

  // --- Herb & flower seeds: obtained by foraging the parent crop ---
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Seeds
  // Herb and flower seeds drop when foraging their parent crop. The native data defines
  // crop_object linkage but does not encode the reverse seed-acquisition path.
  ...Object.fromEntries(
    [
      "seed_basil",
      "seed_chickpea",
      "seed_dill",
      "seed_iris",
      "seed_lilac",
      "seed_marigold",
      "seed_night_queen",
      "seed_oregano",
      "seed_sage",
      "seed_thyme",
      "seed_garlic",
      "seed_heather",
      "seed_moon_fruit",
      "seed_rosemary",
      "seed_viola",
      "seed_burdock_root",
      "seed_jasmine",
      "seed_snapdragon",
      "seed_mystery_bag",
    ].map((id) => [toItemId(id), [{ type: "forage" as const }]]),
  ),

  // --- Quest rewards not encoded in native reward arrays ---
  // breath_of_spring: Spring Festival quest reward
  [toItemId("breath_of_spring")]: [
    {
      availability: { seasons: ["spring"], type: "season" as const },
      festivalId: toFestivalId("spring"),
      type: "festival" as const,
    },
  ],
  // --- Date inspiration items ---
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Dates
  // Each unlocks a date type. The game grants them at runtime, so no native table encodes them:
  // `cutscenes.toml` gives the Inn Menu in Elsie's dating tutorial, and the GML drops the rest
  // only once some date is unlocked & the item's own date isn't.
  // `Digsite.gml`: a dig site on the Eastern Road drops it (`misc.dollhouse_bench_chance`).
  [toItemId("dollhouse_bench")]: [
    {
      activity: "dig_site",
      availability: dateDropWindow(toDateId("park")),
      dateId: toDateId("park"),
      locationId: toLocationId("eastern_road"),
      type: "date_inspiration_drop",
    },
  ],
  // `haydens_weathervane`: Quest reward from "Find the Weathervane"
  [toItemId("haydens_weathervane")]: [
    { questId: toQuestId("find_the_weathervane"), trigger: "completion" as const, type: "quest" },
  ],
  // `heros_ring`: Given in Adeline's 8-heart cutscene
  [toItemId("heros_ring")]: [{ type: "proposal" as const, villagerId: toVillagerId("adeline") }],
  [toItemId("inn_menu")]: [{ cutsceneId: "elsie_dating_tutorial", type: "cutscene" }],
  // `AriFsm.gml`: catching a fish at the Beach drops it (`misc.lovely_seashell_chance`).
  [toItemId("lovely_seashell")]: [
    {
      activity: "fish",
      availability: dateDropWindow(toDateId("beach")),
      dateId: toDateId("beach"),
      locationId: toLocationId("beach"),
      type: "date_inspiration_drop",
    },
  ],

  // `mistril_star_trophy`: Given in mistril_rank cutscene
  [toItemId("mistril_star_trophy")]: [{ level: 10, type: "renown" as const }],
  // `Breakables.gml`: opening a Mines chest drops it (`misc.rough_gemstone_chance`).
  [toItemId("rough_gemstone")]: [
    {
      activity: "mines_chest",
      availability: dateDropWindow(toDateId("gem_cutting")),
      dateId: toDateId("gem_cutting"),
      type: "date_inspiration_drop",
    },
  ],
  // `star_brooch`: Given in shooting_star_morning cutscene
  [toItemId("star_brooch")]: [
    {
      availability: { seasons: ["summer"], type: "season" as const },
      festivalId: toFestivalId("shooting_star"),
      type: "festival" as const,
    },
  ],
  // `star_shaped_cookie`: Given in shooting_star_reina cutscene
  [toItemId("star_shaped_cookie")]: [
    {
      availability: { seasons: ["summer"], type: "season" as const },
      festivalId: toFestivalId("shooting_star"),
      type: "festival" as const,
    },
  ],

  // --- Cooked dishes without recipe: inn-only or event-only foods ---
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Cooking
  // These cooked dishes have no recipe in the crafting system. They are either purchased at the
  // inn, given as quest rewards, or are festival-specific items.
  // Inn-prepared dishes: made by Villagers at the inn, not player-craftable
  ...Object.fromEntries(
    [
      "dragon_horn_mushroom_with_thyme",
      "bucket_brew",
      "mint_gimlet",
      "heavy_mist",
      "humble_pie",
      "confiscated_coffee",
      "pbm_sandwich",
      "pbjt_sandwich",
      "nachos",
      "honey_toast",
      "dark_chocolate",
      "milk_chocolate",
      "white_chocolate",
      "tesserae_cake",
      "soup_of_the_day",
      "soup_of_the_day_gold",
    ].map((id) => [toItemId(id), [{ storeId: toStoreId("inn"), type: "store" as const }]]),
  ),

  // `dragon_horn_mushroom`: Mine forageable in the Ancient Ruins biome
  [toItemId("dragon_horn_mushroom")]: [
    { biomeId: toMinesBiomeId("ancient_ruins"), type: "mine" as const },
  ],
  // `void_powder`: Dropped by void monsters in the Ancient Ruins biome. The native monster is
  // `monsters.cat.cat_void`; `void_cat` is its pet skin, not a monster ID.
  [toItemId("void_powder")]: [{ monsterId: toMonsterId("cat_void"), type: "monster" as const }],
  // `void_stone`: Mine drop from the Ancient Ruins biome, also quest item
  [toItemId("void_stone")]: [{ biomeId: toMinesBiomeId("ancient_ruins"), type: "mine" as const }],
  // --- Mine & exploration items ---
  // dungeons/dungeons.toml spawns both Voidite breakables in the Ancient Ruins.
  // object_prototypes/breakable.toml gives both objects a Voidite drop.
  [toItemId("voidite")]: [{ biomeId: toMinesBiomeId("ancient_ruins"), type: "mine" as const }],

  // --- Monster drops ---
  // mob_coin, medium_mob_coin, large_mob_coin: Currency dropped by mine monsters
  ...Object.fromEntries(
    ["mob_coin", "medium_mob_coin", "large_mob_coin", "tree_coin"].map((id) => [
      toItemId(id),
      [{ monsterId: toMonsterId("any"), type: "monster" as const }],
    ]),
  ),
  [toItemId("abyssal_chest")]: [
    { biomeId: toMinesBiomeId("ancient_ruins"), type: "mine" as const },
  ],
  [toItemId("adept_kitchen")]: [
    {
      storeId: toStoreId("carpenter"),
      type: "upgrade" as const,
      upgradeId: "adept_kitchen",
    },
  ],

  // --- Quest/story items without user-facing acquisition path ---
  // These items exist in the items registry but are obtained through story progression,
  // cutscenes, or special interactions that aren't encoded in reward arrays.
  [toItemId("axe_worn")]: [{ type: "default" as const }],
  // `bomb`: Dropped by monsters and craftable
  [toItemId("bomb")]: [{ monsterId: toMonsterId("any"), type: "monster" as const }],
  [toItemId("clay_key")]: [
    {
      questId: toQuestId("the_dragonsworn_tablet"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],
  // Game 1.0.7: rings the gold coop & barn construction sites (`blueprints.toml`).
  [toItemId("construction_fence_gold")]: [{ type: "default" as const }],

  [toItemId("construction_fence")]: [{ type: "default" as const }],
  [toItemId("cozy_kitchen")]: [
    {
      storeId: toStoreId("carpenter"),
      type: "upgrade" as const,
      upgradeId: "cozy_kitchen",
    },
  ],
  [toItemId("crafting_scroll")]: [{ type: "default" as const }],
  // --- Festival items ---
  // dough_lad_doll: Festival item from the Harvest Festival
  [toItemId("dough_lad_doll")]: [
    {
      availability: { seasons: ["fall"], type: "season" as const },
      festivalId: toFestivalId("harvest"),
      type: "festival" as const,
    },
  ],

  [toItemId("dragonsworn_chest_and_pants")]: [
    {
      questId: toQuestId("the_dragonsworn_tablet"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],
  [toItemId("dragonsworn_greaves")]: [
    {
      questId: toQuestId("the_dragonsworn_tablet"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],

  [toItemId("dragonsworn_helmet")]: [
    {
      questId: toQuestId("the_dragonsworn_tablet"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],
  [toItemId("dungeon_fountain_health")]: [{ type: "default" as const }],

  [toItemId("dungeon_fountain_stamina")]: [{ type: "default" as const }],
  // `seals.toml` maps the `break_earth_seal` cutscene, which grants it, to this quest.
  [toItemId("earth_tablet_rubbing")]: [
    { questId: toQuestId("the_earth_tablet"), trigger: "completion" as const, type: "quest" },
  ],
  [toItemId("fake_essence")]: [
    {
      questId: toQuestId("the_dragonsworn_tablet"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],
  // `seals.toml` maps the `break_fire_seal` cutscene, which grants it, to this quest.
  [toItemId("fire_tablet_rubbing")]: [
    {
      questId: toQuestId("breaking_the_fire_seal"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],
  // --- Quest-specific items ---
  // These items are given during specific quests or cutscenes. The native data encodes the
  // quest/cutscene but not the item reward in the rewards array.
  // `seals.toml` maps the `break_water_seal` cutscene, which grants it, to this quest.
  [toItemId("heart_crystal")]: [
    { questId: toQuestId("the_water_tablet"), trigger: "completion" as const, type: "quest" },
  ],
  // `lopsided_animal`: Festival activity prize (animal contest consolation)
  [toItemId("lopsided_animal")]: [
    {
      activityId: toActivityId("animal_contest"),
      festivalId: toFestivalId("animal"),
      type: "festival_activity" as const,
    },
  ],
  // `magic_key`: Grown from seed_magic_key
  [toItemId("magic_key")]: [{ seedItemId: toItemId("seed_magic_key"), type: "crop" as const }],
  [toItemId("mist_held_item")]: [{ perkId: toPerkId("mist_sight"), type: "perk" as const }],
  // `cutscenes.toml` `great_bird_0.given_items`; it plays overnight once you have a spouse.
  [toItemId("mystical_feather")]: [{ cutsceneId: "great_bird_0", type: "cutscene" }],
  // `pet_skin_mimic`: Dropped by mimics in the mines
  [toItemId("pet_skin_mimic")]: [{ monsterId: toMonsterId("mimic"), type: "monster" as const }],
  [toItemId("purse")]: [{ type: "default" as const }],
  [toItemId("recipe_scroll")]: [{ type: "default" as const }],
  // `seals.toml` maps the `break_ruins_seal_pt_3` cutscene, which grants it, to this quest.
  [toItemId("ruins_tablet_rubbing")]: [
    {
      questId: toQuestId("breaking_the_ruins_seal"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],
  [toItemId("sealing_scroll")]: [
    {
      questId: toQuestId("breaking_the_fire_seal"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],
  // --- Miscellaneous items ---
  // seed_magic_key: Quest-specific seed planted in the Priestess Chamber Field
  [toItemId("seed_magic_key")]: [
    {
      questId: toQuestId("the_dragonsworn_tablet"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],
  // `obj_narrows_cave_chest.gml` fills the hidden chest in `rm_bell_tower_f2` with it.
  [toItemId("song_crystal_another_tower")]: [
    { locationId: toLocationId("bell_tower_f2"), type: "secret_chest" as const },
  ],
  [toItemId("unknown_item")]: [{ type: "default" as const }],
  [toItemId("unusual_seed")]: [
    {
      questId: toQuestId("the_dragonsworn_tablet"),
      trigger: "completion" as const,
      type: "quest",
    },
  ],
  // `void_newt`: Material from the Ancient Ruins biome
  [toItemId("void_newt")]: [{ biomeId: toMinesBiomeId("ancient_ruins"), type: "mine" as const }],
  // `void_set_scroll_bundle`: Obtained from void monsters in Ancient Ruins
  [toItemId("void_set_scroll_bundle")]: [
    { monsterId: toMonsterId("any"), type: "monster" as const },
  ],
  // `seals.toml` maps the `break_water_seal` cutscene, which grants it, to this quest.
  [toItemId("water_tablet_rubbing")]: [
    { questId: toQuestId("the_water_tablet"), trigger: "completion" as const, type: "quest" },
  ],
  [toItemId("world_fountain")]: [{ type: "default" as const }],
});

const ITEM_SOURCE_REPLACEMENTS: Partial<Record<ItemId, Source[]>> = {
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Big_Cookie
  // Native evidence: letters.toml adeline_4h_reward_2 grants this when the
  // adeline_4h_cookie world fact is set; heart_quests.toml identifies A Rewarding Choice as
  // Adeline's four-heart choice. The runtime-only link is recorded as a reviewed replacement.
  [toItemId("big_cookie")]: [
    {
      questId: toQuestId("a_rewarding_choice"),
      trigger: "dialogue_choice",
      type: "quest",
    },
  ],
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Maple%27s_Aldarian_Star_Drawing
  // Native evidence: the item description ties the drawing to the contest won with Reina, and
  // heart_quests.toml identifies that contest as Reina's eight-heart quest. The reward edge is
  // runtime-only, so this is a reviewed replacement rather than a native extractor rule.
  [toItemId("maples_drawing")]: [
    {
      questId: toQuestId("the_aldarian_cooking_contest"),
      trigger: "completion",
      type: "quest",
    },
  ],
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Void_Herb
  // Foraging in any Mines biome is wiki-supported. Completion of “Find the Magic Key” is an
  // explicit project-owner-reviewed gate because the structured assets do not encode it here.
  [toItemId("void_herb")]: [
    {
      availability: {
        questId: toQuestId("find_the_magic_key"),
        state: "completed",
        type: "quest",
      },
      locationIds: [toLocationId("mines")],
      type: "forage",
    },
  ],
};

// Wiki: https://fieldsofmistria.wiki.gg/wiki/Dragon_Cleric_Set
// The Dragon Cleric set (Diadem, Earrings, Robes, Boots, Cape) is obtained from the Ritual
// Chamber in the mines. The Ritual Chamber becomes accessible after unlocking the Lost to History
// perk. No native acquisition table encodes these rewards.
const COSMETIC_OVERRIDES: Partial<Record<CosmeticId, Source[]>> = {
  [toCosmeticId("back_gear_dragon_cleric_cape")]: [
    { perkId: toPerkId("lost_to_history"), type: "ritual_chamber" as const },
  ],
  [toCosmeticId("face_gear_dragon_cleric_earrings")]: [
    { perkId: toPerkId("lost_to_history"), type: "ritual_chamber" as const },
  ],
  [toCosmeticId("head_dragon_cleric_diadem")]: [
    { perkId: toPerkId("lost_to_history"), type: "ritual_chamber" as const },
  ],
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Mimic
  // The Mimic Hat drops from feeding mimics in the mines. The native data has no drops or
  // feed_reward table for mimics; the reward appears to be determined at runtime.
  [toCosmeticId("head_mimic_hat")]: [
    { monsterId: toMonsterId("mimic"), type: "monster_feed" as const },
  ],
  [toCosmeticId("robe_dragon_cleric")]: [
    { perkId: toPerkId("lost_to_history"), type: "ritual_chamber" as const },
  ],
  [toCosmeticId("shoes_boots_dragon_cleric")]: [
    { perkId: toPerkId("lost_to_history"), type: "ritual_chamber" as const },
  ],
};

const reviewedSourceEntries = (
  values: Readonly<Partial<Record<string, readonly Source[]>>>,
): ReviewedEntry<readonly Source[]>[] =>
  Object.entries(values).map(([id, value]) => ({
    evidence: `Owner-reviewed acquisition table migrated for #414; ${id} source-group evidence is retained in pipeline/src/overrides/sources.ts`,
    id,
    reason:
      "Native reward arrays omit or misidentify this runtime acquisition path; source-group comments retain the specific encoding gap",
    value: value ?? [],
  }));

export { COSMETIC_OVERRIDES, getItemOverrides, ITEM_SOURCE_REPLACEMENTS, reviewedSourceEntries };
