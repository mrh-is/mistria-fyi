import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Source } from "#lib/types/acquisition.js";
import type { ItemId, PerkId, QuestId, VillagerId } from "#lib/types/tracker-data.js";

import { assembleTrackerData } from "./assemble.js";
import type { AssembleOptions } from "./assemble/context.js";
import { APP_UI_STRINGS } from "./localize/ui-strings.js";
import { createMemoryLocalizer, makeFiddle } from "./test-helpers.js";

const turnip = "turnip" as ItemId;

const miscLocal = Object.fromEntries(
  APP_UI_STRINGS.map((request) =>
    typeof request === "string" ? [request, request] : [request.miscLocalKey, `The ${request.id}`],
  ),
);

/**
 * The smallest fiddle that passes every extractor & validation: tables the reference index
 * requires, the villagers, quests & Almanac section that reviewed visibility rules name, the
 * Mistmare, its perk, & its Horse Statue quest, and every app UI string.
 */
const syntheticFiddle = () =>
  makeFiddle({
    cutscenes: {
      find_the_weathervane: {
        quest_to_start: "find_the_weathervane",
        requirements: { seen_cutscene: "find_the_weathervane_setup" },
      },
      find_the_weathervane_setup: {},
    },
    dates: {},
    dungeons: { dungeons: { biomes: [] }, misc: { max_floors: 10 } },
    fish: {},
    fishing: { chest_tables: {} },
    items: {
      crops: {
        vegetables: {
          turnip: { icon_sprite: "spr_ui_item_turnip", name: "Turnip", tags: ["crop"] },
        },
      },
      other: {
        song_crystals: {
          song_crystal_farm_boy: {
            icon_sprite: "spr_ui_item_song_crystal_farm_boy",
            name: "Song Crystal - Farm Boy",
            tags: ["song_crystal"],
          },
        },
      },
    },
    locations: {},
    misc: {
      ari_stats: { starting_inventory: ["turnip", "song_crystal_farm_boy"] },
      chicken_statue: { high_price: 2, low_price: 1 },
      wishing_well: { high_price: 2, low_price: 1 },
    },
    misc_local: {
      ...miscLocal,
      crops: "Crops",
      mistmare: "Mistmare",
      song_crystal: "Song Crystals",
    },
    monsters: {},
    npcs: {
      adeline: {
        birthday: { day: 3, season: "spring" },
        icon_sprite: "spr_ui_generic_icon_npc_adeline",
        name: "Adeline",
      },
      // Category visibility hard-codes the cooking & mission quest givers.
      stillwell: {
        birthday: { day: 7, season: "fall" },
        icon_sprite: "spr_ui_generic_icon_npc_stillwell",
        name: "Stillwell",
      },
      taliferro: {
        birthday: { day: 12, season: "winter" },
        icon_sprite: "spr_ui_generic_icon_npc_taliferro",
        name: "Taliferro",
      },
    },
    object_prototypes: {},
    perks: { horsepower: { name: "Horsepower" } },
    pets: { variants: {} },
    quests: {
      heart_quests: {
        adeline_pregnancy_request: {
          name: "A Craving",
          stages: [{ queries: [{ npc: "adeline" }] }],
        },
      },
      // Villager visibility hard-codes the market upgrades that bring these villagers to town.
      story_quests: {
        breaking_the_fire_seal: { name: "Breaking the Fire Seal" },
        find_the_magic_key: { name: "Find the Magic Key" },
        find_the_weathervane: { name: "Find the Weathervane" },
        meet_the_new_vendors: { name: "Meet the New Vendors" },
        stone_refinery: { name: "Stone Refinery" },
        the_fire_tablet: { name: "The Fire Tablet" },
        upgrade_the_saturday_market: { name: "Upgrade the Saturday Market" },
        upgrade_the_saturday_market_plaza: { name: "Upgrade the Saturday Market Plaza" },
      },
    },
    ranching: {
      animals: {
        horse: {
          core: { name: "Horse" },
          variants: {
            mistmare: { acquirable: false, female: { ui_key: "mistmare" }, name: "Mistmare" },
          },
        },
      },
    },
    requirements: { repaired_horse_statue: { seen_cutscene: "find_the_weathervane_setup" } },
    seals: {},
    ui: {
      character_customization: {},
      menus: {
        sub_menus: {
          almanac: {
            categories: [
              { key: "crops", tags: ["crop"] },
              { key: "song_crystal", tags: ["song_crystal"] },
            ],
          },
        },
      },
      skill_menu: {
        mount: {
          tier_1: [
            { essence: 200, icon: "spr_ui_skills_mount_icon_horsepower", perk: "horsepower" },
          ],
        },
      },
    },
  });

const localizer = createMemoryLocalizer({
  translations: { jpn: { "npcs/adeline/name": "アデリン" } },
});

const options: AssembleOptions = {
  reviewedDiagnostics: [],
  reviewedItemVariants: [],
  reviewedOverrides: { cosmetics: {}, itemReplacements: {}, items: {} },
  version: "1.0.0",
};
const assembleSyntheticFiddle = () => {
  const { iconSpritesByItemId, iconSpritesByVillagerId, trackerData } = assembleTrackerData(
    syntheticFiddle(),
    localizer,
    options,
  );
  return { iconSpritesByItemId, iconSpritesByVillagerId, trackerData };
};

describe("assembleTrackerData: validation & assembly", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    return () => {
      vi.restoreAllMocks();
    };
  });

  it("rejects malformed output before returning it for publication", () => {
    const fiddle = syntheticFiddle();
    const npcs = fiddle.npcs as Record<string, { birthday: { season: string } }>;
    npcs.adeline.birthday.season = "autumn";

    expect(() => assembleTrackerData(fiddle, localizer, options)).toThrow(/season/u);
  });

  it("assembles items, the Almanac, & pregnancy quests into validated tracker data", () => {
    const { trackerData } = assembleSyntheticFiddle();

    expect(trackerData.version).toBe("1.0.0");
    expect(trackerData.items[turnip]).toStrictEqual({
      category: "crops",
      sources: [{ type: "default" }],
    });
    expect(trackerData.almanac).toStrictEqual({
      crops: { items: [{ itemIds: ["turnip"] }] },
      song_crystal: {
        items: [{ itemIds: ["song_crystal_farm_boy"] }],
        visibility: { questId: "meet_the_new_vendors", type: "questCompleted" },
      },
    });
    expect(trackerData.pregnancyQuestByVillager).toStrictEqual({
      adeline: "adeline_pregnancy_request",
    });
    expect(trackerData.quests.heart["adeline_pregnancy_request" as QuestId]).toStrictEqual({
      heartLevel: 10,
      sources: [],
      villager: "adeline",
    });
  });

  it("assigns Villager, cooking, & mount visibility", () => {
    const { trackerData } = assembleSyntheticFiddle();

    expect(trackerData.villagers["taliferro" as VillagerId].visibility).toStrictEqual({
      questId: "upgrade_the_saturday_market",
      type: "questCompleted",
    });
    expect(trackerData.categoryVisibility.cooking).toStrictEqual({
      type: "villagerKnown",
      villagerId: "taliferro",
    });
    expect(trackerData.mount.perks["horsepower" as PerkId]).toStrictEqual({
      sources: [
        {
          cost: 200,
          mountAppearanceId: "mistmare",
          type: "horse_statue",
          visibility: { type: "always" },
        },
      ],
      // The perk needs the Mistmare, so it shares the Mistmare's gate.
      visibility: { questId: "find_the_weathervane", type: "questAvailable" },
    });
  });

  it("emits item & Villager sprite IDs alongside tracker data", () => {
    const { iconSpritesByItemId, iconSpritesByVillagerId } = assembleSyntheticFiddle();

    expect(iconSpritesByItemId).toStrictEqual({
      song_crystal_farm_boy: "spr_ui_item_song_crystal_farm_boy",
      turnip: "spr_ui_item_turnip",
    });
    expect(Object.keys(iconSpritesByVillagerId)).toStrictEqual([
      "adeline",
      "stillwell",
      "taliferro",
    ]);
  });
});

describe("assembleTrackerData: localization & reviewed overrides", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    return () => {
      vi.restoreAllMocks();
    };
  });

  it("localizes chunks through the injected localizer, in staging order", () => {
    const { localeChunks } = assembleTrackerData(syntheticFiddle(), localizer, options);

    expect(localeChunks.map((chunk) => chunk.category)).toStrictEqual([
      "villagers",
      "dates",
      "festivals",
      "museum_wings",
      "perks",
      "pets/cosmetic_sets",
      "quests",
      "skills",
      "spells",
      "stores",
      "animals",
      "cosmetics",
      "cosmetics/subcategories",
      "ui",
      "mines",
      "mount",
      "town-ranks",
      "items",
      "recipes",
      "pets/skins",
      "treasure-chest-tiers",
      "locations",
    ]);

    const perks = localeChunks.find((chunk) => chunk.category === "perks");

    expect(perks?.byLocale.en.horsepower).toBe("Horsepower");

    const villagers = localeChunks.find((chunk) => chunk.category === "villagers");

    expect(villagers?.byLocale.ja.adeline).toBe("アデリン");
    expect(villagers?.byLocale.fr.adeline).toBe("Adeline");
    expect(localeChunks.find((chunk) => chunk.category === "items")?.byLocale.en).toStrictEqual({
      song_crystal_farm_boy: "Song Crystal - Farm Boy",
      turnip: "Turnip",
    });
  });

  it("merges reviewed overrides with native sources", () => {
    const wishingWell: Source = { cost: 100, type: "wishing_well" };

    const { trackerData } = assembleTrackerData(syntheticFiddle(), localizer, {
      ...options,
      reviewedOverrides: {
        cosmetics: {},
        itemReplacements: {},
        items: { [turnip]: [wishingWell] },
      },
    });

    expect(trackerData.items[turnip].sources).toStrictEqual([wishingWell, { type: "default" }]);
  });

  it("fails instead of returning data when a reviewed override has no target", () => {
    expect(() =>
      assembleTrackerData(syntheticFiddle(), localizer, {
        ...options,
        reviewedOverrides: {
          cosmetics: {},
          itemReplacements: {},
          items: { ["missing_item" as ItemId]: [{ type: "default" }] },
        },
      }),
    ).toThrow(/missing-target at items\.missing_item/u);
  });

  it("fails instead of emitting an item with no acquisition sources", () => {
    const fiddle = syntheticFiddle();
    (fiddle.misc as { ari_stats: { starting_inventory: string[] } }).ari_stats.starting_inventory =
      [];

    expect(() => assembleTrackerData(fiddle, localizer, options)).toThrow(
      "items.turnip has no acquisition sources",
    );
  });

  it("defaults to the installed game's reviewed overrides & diagnostics", () => {
    const {
      reviewedDiagnostics: _diagnostics,
      reviewedOverrides: _overrides,
      ...defaults
    } = options;

    // The synthetic fiddle defines none of the reviewed targets, so the real lists fail loudly.
    expect(() => assembleTrackerData(syntheticFiddle(), localizer, defaults)).toThrow(
      /Pipeline diagnostics failed:[\s\S]*missing-target[\s\S]*Obsolete reviewed diagnostic/u,
    );
  });
});
