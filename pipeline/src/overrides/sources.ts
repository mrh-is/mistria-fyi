import type {
  ActivityId,
  AvailabilityCondition,
  LocationId,
  MonsterId,
  Source,
  StationId,
} from "#lib/types/acquisition.js";
import type {
  CosmeticId,
  DateId,
  FestivalId,
  ItemId,
  MinesBiomeId,
  PerkId,
  QuestId,
  StoreId,
  VillagerId,
} from "#lib/types/tracker-data.js";

import type { ReviewedEntry } from "./entry.js";

/** The GML drops a date inspiration item once any date is unlocked, until its own date is. */
function dateDropWindow(dateId: DateId): AvailabilityCondition {
  return {
    conditions: [
      { type: "dateUnlocked" },
      { condition: { dateId, type: "dateUnlocked" }, type: "not" },
    ],
    type: "all",
  };
}

// Wiki: https://fieldsofmistria.wiki.gg/wiki/Void_Cake
// Void Cake is a conditional dialogue reward in "The Dragonsworn Tablet" quest. The player
// receives it by repeatedly refusing to raise friendship with Eiland when speaking to the Priestess.
// No native data table encodes this acquisition path.
export function getItemOverrides(wishingWellCost: number): Partial<Record<ItemId, Source[]>> {
  return {
    // Wiki: https://fieldsofmistria.wiki.gg/wiki/Big_Egg
    // The Chicken Statue awards one Big Egg after the player has bred at least one Chicken of every
    // tier. The item and its soulbind flag are native, but this one-time unlock is runtime-only.
    ["big_egg" as ItemId]: [
      { type: "chicken_statue" as const, unlockCondition: "breed_all_chicken_tiers" as const },
    ],
    ["dragon_mosaic_flooring" as ItemId]: [
      { cost: wishingWellCost, type: "wishing_well" as const },
    ],

    // --- Dragon set furniture: Wishing well (commented out in wishing_well.toml) ---
    // Wiki: https://fieldsofmistria.wiki.gg/wiki/Wishing_Well
    // These two dragon set items are tagged dragon_wishing_well_set but are commented out in
    // wishing_well.toml's large_roll. The tag is evidence of intended acquisition path; the
    // items are present in the almanac and have full descriptions.
    ["dragon_relief_wallpaper" as ItemId]: [
      { cost: wishingWellCost, type: "wishing_well" as const },
    ],
    // Wiki: https://fieldsofmistria.wiki.gg/wiki/Void_Cake
    // Void Cake is a conditional dialogue reward in "The Dragonsworn Tablet" quest. The player
    // receives it by repeatedly refusing to raise friendship with Eiland when speaking to the
    // Priestess. No native data table encodes this acquisition path.
    ["void_cake" as ItemId]: [
      {
        questId: "the_dragonsworn_tablet" as QuestId,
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
      ].map((id) => [id as ItemId, [{ cost: wishingWellCost, type: "wishing_well" as const }]]),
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
        id as ItemId,
        [
          {
            type: "lost_and_found" as const,
            visibility: {
              questId: "lost_and_found" as QuestId,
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
        id as ItemId,
        [{ stationId: "apiary" as StationId, type: "station" as const }],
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
        id as ItemId,
        [{ stationId: "terrarium" as StationId, type: "station" as const }],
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
      ].map((id) => [id as ItemId, [{ type: "forage" as const }]]),
    ),

    // --- Quest rewards not encoded in native reward arrays ---
    // breath_of_spring: Spring Festival quest reward
    ["breath_of_spring" as ItemId]: [
      {
        availability: { seasons: ["spring"], type: "season" as const },
        festivalId: "spring" as FestivalId,
        type: "festival" as const,
      },
    ],
    // --- Date inspiration items ---
    // Wiki: https://fieldsofmistria.wiki.gg/wiki/Dates
    // Each unlocks a date type. The game grants them at runtime, so no native table encodes them:
    // `cutscenes.toml` gives the Inn Menu in Elsie's dating tutorial, and the GML drops the rest
    // only once some date is unlocked & the item's own date isn't.
    // `Digsite.gml`: a dig site on the Eastern Road drops it (`misc.dollhouse_bench_chance`).
    ["dollhouse_bench" as ItemId]: [
      {
        activity: "dig_site",
        availability: dateDropWindow("park" as DateId),
        dateId: "park" as DateId,
        locationId: "eastern_road" as LocationId,
        type: "date_inspiration_drop",
      },
    ],
    // `haydens_weathervane`: Quest reward from "Find the Weathervane"
    ["haydens_weathervane" as ItemId]: [
      { questId: "find_the_weathervane" as QuestId, trigger: "completion" as const, type: "quest" },
    ],
    // `heros_ring`: Given in Adeline's 8-heart cutscene
    ["heros_ring" as ItemId]: [{ type: "proposal" as const, villagerId: "adeline" as VillagerId }],
    ["inn_menu" as ItemId]: [{ cutsceneId: "elsie_dating_tutorial", type: "cutscene" }],
    // `AriFsm.gml`: catching a fish at the Beach drops it (`misc.lovely_seashell_chance`).
    ["lovely_seashell" as ItemId]: [
      {
        activity: "fish",
        availability: dateDropWindow("beach" as DateId),
        dateId: "beach" as DateId,
        locationId: "beach" as LocationId,
        type: "date_inspiration_drop",
      },
    ],

    // `mistril_star_trophy`: Given in mistril_rank cutscene
    ["mistril_star_trophy" as ItemId]: [{ level: 10, type: "renown" as const }],
    // `Breakables.gml`: opening a Mines chest drops it (`misc.rough_gemstone_chance`).
    ["rough_gemstone" as ItemId]: [
      {
        activity: "mines_chest",
        availability: dateDropWindow("gem_cutting" as DateId),
        dateId: "gem_cutting" as DateId,
        type: "date_inspiration_drop",
      },
    ],
    // `star_brooch`: Given in shooting_star_morning cutscene
    ["star_brooch" as ItemId]: [
      {
        availability: { seasons: ["summer"], type: "season" as const },
        festivalId: "shooting_star" as FestivalId,
        type: "festival" as const,
      },
    ],
    // `star_shaped_cookie`: Given in shooting_star_reina cutscene
    ["star_shaped_cookie" as ItemId]: [
      {
        availability: { seasons: ["summer"], type: "season" as const },
        festivalId: "shooting_star" as FestivalId,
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
      ].map((id) => [id as ItemId, [{ storeId: "inn" as StoreId, type: "store" as const }]]),
    ),

    // `dragon_horn_mushroom`: Mine forageable in the Ancient Ruins biome
    ["dragon_horn_mushroom" as ItemId]: [
      { biomeId: "ancient_ruins" as MinesBiomeId, type: "mine" as const },
    ],
    // `void_powder`: Dropped by void monsters in the Ancient Ruins biome. The native monster is
    // `monsters.cat.cat_void`; `void_cat` is its pet skin, not a monster ID.
    ["void_powder" as ItemId]: [{ monsterId: "cat_void" as MonsterId, type: "monster" as const }],
    // `void_stone`: Mine drop from the Ancient Ruins biome, also quest item
    ["void_stone" as ItemId]: [{ biomeId: "ancient_ruins" as MinesBiomeId, type: "mine" as const }],
    // --- Mine & exploration items ---
    // dungeons/dungeons.toml spawns both Voidite breakables in the Ancient Ruins.
    // object_prototypes/breakable.toml gives both objects a Voidite drop.
    ["voidite" as ItemId]: [{ biomeId: "ancient_ruins" as MinesBiomeId, type: "mine" as const }],

    // --- Monster drops ---
    // mob_coin, medium_mob_coin, large_mob_coin: Currency dropped by mine monsters
    ...Object.fromEntries(
      ["mob_coin", "medium_mob_coin", "large_mob_coin", "tree_coin"].map((id) => [
        id as ItemId,
        [{ monsterId: "any" as MonsterId, type: "monster" as const }],
      ]),
    ),
    ["abyssal_chest" as ItemId]: [
      { biomeId: "ancient_ruins" as MinesBiomeId, type: "mine" as const },
    ],
    ["adept_kitchen" as ItemId]: [
      {
        storeId: "carpenter" as StoreId,
        type: "upgrade" as const,
        upgradeId: "adept_kitchen",
      },
    ],

    // --- Quest/story items without user-facing acquisition path ---
    // These items exist in the items registry but are obtained through story progression,
    // cutscenes, or special interactions that aren't encoded in reward arrays.
    ["axe_worn" as ItemId]: [{ type: "default" as const }],
    // `bomb`: Dropped by monsters and craftable
    ["bomb" as ItemId]: [{ monsterId: "any" as MonsterId, type: "monster" as const }],
    ["clay_key" as ItemId]: [
      {
        questId: "the_dragonsworn_tablet" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],
    // Game 1.0.7: rings the gold coop & barn construction sites (`blueprints.toml`).
    ["construction_fence_gold" as ItemId]: [{ type: "default" as const }],

    ["construction_fence" as ItemId]: [{ type: "default" as const }],
    ["cozy_kitchen" as ItemId]: [
      {
        storeId: "carpenter" as StoreId,
        type: "upgrade" as const,
        upgradeId: "cozy_kitchen",
      },
    ],
    ["crafting_scroll" as ItemId]: [{ type: "default" as const }],
    // --- Festival items ---
    // dough_lad_doll: Festival item from the Harvest Festival
    ["dough_lad_doll" as ItemId]: [
      {
        availability: { seasons: ["fall"], type: "season" as const },
        festivalId: "harvest" as FestivalId,
        type: "festival" as const,
      },
    ],

    ["dragonsworn_chest_and_pants" as ItemId]: [
      {
        questId: "the_dragonsworn_tablet" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],
    ["dragonsworn_greaves" as ItemId]: [
      {
        questId: "the_dragonsworn_tablet" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],

    ["dragonsworn_helmet" as ItemId]: [
      {
        questId: "the_dragonsworn_tablet" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],
    ["dungeon_fountain_health" as ItemId]: [{ type: "default" as const }],

    ["dungeon_fountain_stamina" as ItemId]: [{ type: "default" as const }],
    // `seals.toml` maps the `break_earth_seal` cutscene, which grants it, to this quest.
    ["earth_tablet_rubbing" as ItemId]: [
      { questId: "the_earth_tablet" as QuestId, trigger: "completion" as const, type: "quest" },
    ],
    ["fake_essence" as ItemId]: [
      {
        questId: "the_dragonsworn_tablet" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],
    // `seals.toml` maps the `break_fire_seal` cutscene, which grants it, to this quest.
    ["fire_tablet_rubbing" as ItemId]: [
      {
        questId: "breaking_the_fire_seal" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],
    // --- Quest-specific items ---
    // These items are given during specific quests or cutscenes. The native data encodes the
    // quest/cutscene but not the item reward in the rewards array.
    // `seals.toml` maps the `break_water_seal` cutscene, which grants it, to this quest.
    ["heart_crystal" as ItemId]: [
      { questId: "the_water_tablet" as QuestId, trigger: "completion" as const, type: "quest" },
    ],
    // `lopsided_animal`: Festival activity prize (animal contest consolation)
    ["lopsided_animal" as ItemId]: [
      {
        activityId: "animal_contest" as ActivityId,
        festivalId: "animal" as FestivalId,
        type: "festival_activity" as const,
      },
    ],
    // `magic_key`: Grown from seed_magic_key
    ["magic_key" as ItemId]: [{ seedItemId: "seed_magic_key" as ItemId, type: "crop" as const }],
    ["mist_held_item" as ItemId]: [{ perkId: "mist_sight" as PerkId, type: "perk" as const }],
    // `cutscenes.toml` `great_bird_0.given_items`; it plays overnight once you have a spouse.
    ["mystical_feather" as ItemId]: [{ cutsceneId: "great_bird_0", type: "cutscene" }],
    // `pet_skin_mimic`: Dropped by mimics in the mines
    ["pet_skin_mimic" as ItemId]: [{ monsterId: "mimic" as MonsterId, type: "monster" as const }],
    ["purse" as ItemId]: [{ type: "default" as const }],
    ["recipe_scroll" as ItemId]: [{ type: "default" as const }],
    // `seals.toml` maps the `break_ruins_seal_pt_3` cutscene, which grants it, to this quest.
    ["ruins_tablet_rubbing" as ItemId]: [
      {
        questId: "breaking_the_ruins_seal" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],
    ["sealing_scroll" as ItemId]: [
      {
        questId: "breaking_the_fire_seal" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],
    // --- Miscellaneous items ---
    // seed_magic_key: Quest-specific seed planted in the Priestess Chamber Field
    ["seed_magic_key" as ItemId]: [
      {
        questId: "the_dragonsworn_tablet" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],
    // `obj_narrows_cave_chest.gml` fills the hidden chest in `rm_bell_tower_f2` with it.
    ["song_crystal_another_tower" as ItemId]: [
      { locationId: "bell_tower_f2" as LocationId, type: "secret_chest" as const },
    ],
    ["unknown_item" as ItemId]: [{ type: "default" as const }],
    ["unusual_seed" as ItemId]: [
      {
        questId: "the_dragonsworn_tablet" as QuestId,
        trigger: "completion" as const,
        type: "quest",
      },
    ],
    // `void_newt`: Material from the Ancient Ruins biome
    ["void_newt" as ItemId]: [{ biomeId: "ancient_ruins" as MinesBiomeId, type: "mine" as const }],
    // `void_set_scroll_bundle`: Obtained from void monsters in Ancient Ruins
    ["void_set_scroll_bundle" as ItemId]: [
      { monsterId: "any" as MonsterId, type: "monster" as const },
    ],
    // `seals.toml` maps the `break_water_seal` cutscene, which grants it, to this quest.
    ["water_tablet_rubbing" as ItemId]: [
      { questId: "the_water_tablet" as QuestId, trigger: "completion" as const, type: "quest" },
    ],
    ["world_fountain" as ItemId]: [{ type: "default" as const }],
  };
}

export const ITEM_SOURCE_REPLACEMENTS: Partial<Record<ItemId, Source[]>> = {
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Big_Cookie
  // Native evidence: letters.toml adeline_4h_reward_2 grants this when the
  // adeline_4h_cookie world fact is set; heart_quests.toml identifies A Rewarding Choice as
  // Adeline's four-heart choice. The runtime-only link is recorded as a reviewed replacement.
  ["big_cookie" as ItemId]: [
    {
      questId: "a_rewarding_choice" as QuestId,
      trigger: "dialogue_choice",
      type: "quest",
    },
  ],
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Maple%27s_Aldarian_Star_Drawing
  // Native evidence: the item description ties the drawing to the contest won with Reina, and
  // heart_quests.toml identifies that contest as Reina's eight-heart quest. The reward edge is
  // runtime-only, so this is a reviewed replacement rather than a native extractor rule.
  ["maples_drawing" as ItemId]: [
    {
      questId: "the_aldarian_cooking_contest" as QuestId,
      trigger: "completion",
      type: "quest",
    },
  ],
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Void_Herb
  // Foraging in any Mines biome is wiki-supported. Completion of “Find the Magic Key” is an
  // explicit project-owner-reviewed gate because the structured assets do not encode it here.
  ["void_herb" as ItemId]: [
    {
      availability: {
        questId: "find_the_magic_key" as QuestId,
        state: "completed",
        type: "quest",
      },
      locationIds: ["mines" as LocationId],
      type: "forage",
    },
  ],
};

// Wiki: https://fieldsofmistria.wiki.gg/wiki/Dragon_Cleric_Set
// The Dragon Cleric set (Diadem, Earrings, Robes, Boots, Cape) is obtained from the Ritual
// Chamber in the mines. The Ritual Chamber becomes accessible after unlocking the Lost to History
// perk. No native acquisition table encodes these rewards.
export const COSMETIC_OVERRIDES: Partial<Record<CosmeticId, Source[]>> = {
  ["back_gear_dragon_cleric_cape" as CosmeticId]: [
    { perkId: "lost_to_history" as PerkId, type: "ritual_chamber" as const },
  ],
  ["face_gear_dragon_cleric_earrings" as CosmeticId]: [
    { perkId: "lost_to_history" as PerkId, type: "ritual_chamber" as const },
  ],
  ["head_dragon_cleric_diadem" as CosmeticId]: [
    { perkId: "lost_to_history" as PerkId, type: "ritual_chamber" as const },
  ],
  // Wiki: https://fieldsofmistria.wiki.gg/wiki/Mimic
  // The Mimic Hat drops from feeding mimics in the mines. The native data has no drops or
  // feed_reward table for mimics; the reward appears to be determined at runtime.
  ["head_mimic_hat" as CosmeticId]: [
    { monsterId: "mimic" as MonsterId, type: "monster_feed" as const },
  ],
  ["robe_dragon_cleric" as CosmeticId]: [
    { perkId: "lost_to_history" as PerkId, type: "ritual_chamber" as const },
  ],
  ["shoes_boots_dragon_cleric" as CosmeticId]: [
    { perkId: "lost_to_history" as PerkId, type: "ritual_chamber" as const },
  ],
};

export function reviewedSourceEntries(
  values: Partial<Record<string, Source[]>>,
): ReviewedEntry<Source[]>[] {
  return Object.entries(values).map(([id, value]) => ({
    evidence: `Owner-reviewed acquisition table migrated for #414; ${id} source-group evidence is retained in pipeline/src/overrides/sources.ts`,
    id,
    reason:
      "Native reward arrays omit or misidentify this runtime acquisition path; source-group comments retain the specific encoding gap",
    value: value ?? [],
  }));
}
