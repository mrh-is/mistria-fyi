import { assert, describe, expect, it } from "vitest";

import type { Source } from "#lib/types/acquisition.js";
import type {
  AlmanacCategoryId,
  AnimalId,
  CosmeticId,
  ItemId,
  MountAppearanceId,
  PerkId,
  QuestId,
  RecipeId,
  SkillId,
  SpellId,
  StoreId,
  TrackerData,
  VillagerId,
} from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { CutsceneQuestMap } from "../extract/cutscene-quest-entry.js";
import type { QuestChainData } from "../extract/quest-chains.js";
import { makeFiddle as makeFiddleWithProvenance } from "../test-helpers.js";
import {
  assignEntityVisibility,
  stampStoreVisibility,
  stampVillagerVisibility,
} from "./entity-visibility.js";
import { extractHeartLevelChanges } from "./heart-level-changes.js";
import {
  CROWN_QUEST_RENOWN_LEVEL,
  extractCategoryVisibility,
  extractFetchQuestVisibility,
} from "./quest-visibility.js";

// TypeScript only narrows after an assertion function whose variable has a written type.
const assertSourceWithDetails: (
  source: Source,
) => asserts source is Exclude<Source, { type: "default" }> = (source) => {
  assert(source.type !== "default", "expected a source with details, got { type: 'default' }");
};

const emptyCutsceneMap: CutsceneQuestMap = {};

// Minimal fiddle factory, following the pattern established in quest-chains.test.ts.
const makeFiddle = (overrides: {
  cutscenes?: Record<string, Record<string, unknown>>;
  quests?: Record<string, Record<string, unknown>>;
  ranching?: Record<string, unknown>;
  requirements?: Record<string, unknown>;
  stores?: Record<string, unknown>;
}) =>
  makeFiddleWithProvenance({
    cutscenes: overrides.cutscenes ?? {},
    quests: overrides.quests ?? {},
    ranching: overrides.ranching ?? { animals: {} },
    requirements: overrides.requirements ?? {},
    stores: overrides.stores ?? {},
  });

const makeQuestChains = (overrides: Partial<QuestChainData>): QuestChainData => ({
  cooking: [],
  crown: [],
  fetch: {},
  heart: {},
  mission: [],
  story: {},
  ...overrides,
});

const DEFAULT_QUESTS = { cooking: {}, crown: {}, fetch: {}, heart: {}, mission: {}, story: {} };

const makeTrackerData = (overrides: Record<string, unknown>): Stateful<TrackerData> => {
  const { quests: questOverrides, ...rest } = overrides;
  return {
    almanac: { ["song_crystal" as AlmanacCategoryId]: { items: [] } },
    animals: {},
    categoryVisibility: {},
    cosmeticSlots: {},
    cosmetics: {},
    dates: {},
    festivals: {},
    items: {},
    mines: { biomes: [], monsters: {}, seals: [], spells: {} },
    mount: { appearances: {}, perks: {} },
    museum: {},
    perkTierLevels: [1, 10, 20, 45, 60],
    pets: { cosmetics: {}, skins: {} },
    pregnancyQuestByVillager: {},
    questOrder: {},
    quests: { ...DEFAULT_QUESTS, ...(questOverrides as object) },
    recipes: {},
    renown: { rewards: [], townRanks: [] },
    skills: {},
    stations: {},
    stores: {},
    treasureChestTiers: {},
    version: "test",
    villagers: {},
    ...rest,
  };
};

describe(stampStoreVisibility, () => {
  it("does not stamp starter stores", () => {
    const trackerData = makeTrackerData({
      stores: {
        carpenter: { name: "Carpenter" },
        general: { name: "General" },
        hayden: { name: "Hayden" },
        inn: { name: "Inn" },
      },
    });
    stampStoreVisibility(trackerData);

    expect(trackerData.stores["carpenter" as StoreId].visibility).toBeUndefined();
    expect(trackerData.stores["general" as StoreId].visibility).toBeUndefined();
    expect(trackerData.stores["hayden" as StoreId].visibility).toBeUndefined();
    expect(trackerData.stores["inn" as StoreId].visibility).toBeUndefined();
  });

  it("stamps questCompleted for Villager market stalls", () => {
    const trackerData = makeTrackerData({
      stores: {
        darcy: { name: "Darcy" },
        wheedle: { name: "Wheedle" },
      },
    });
    stampStoreVisibility(trackerData);

    expect(trackerData.stores["darcy" as StoreId].visibility).toStrictEqual({
      questId: "repair_the_bridge",
      type: "questCompleted",
    });
    expect(trackerData.stores["wheedle" as StoreId].visibility).toStrictEqual({
      questId: "upgrade_the_saturday_market",
      type: "questCompleted",
    });
  });

  it("leaves Balor without visibility", () => {
    const trackerData = makeTrackerData({
      stores: { balor: { name: "Balor" } },
    });
    stampStoreVisibility(trackerData);

    expect(trackerData.stores["balor" as StoreId].visibility).toBeUndefined();
  });
});

describe(stampVillagerVisibility, () => {
  it("gates Caldarus behind breaking the fire seal", () => {
    const trackerData = makeTrackerData({
      villagers: {
        caldarus: { birthday: { day: 1, season: "spring" }, name: "Caldarus" },
      },
    });
    stampVillagerVisibility(trackerData);

    expect(trackerData.villagers["caldarus" as VillagerId].visibility).toStrictEqual({
      questId: "breaking_the_fire_seal",
      type: "questCompleted",
    });
  });

  it("gates Seridia behind breaking the final seal", () => {
    const trackerData = makeTrackerData({
      villagers: {
        seridia: { birthday: { day: 1, season: "spring" }, name: "Seridia" },
      },
    });
    stampVillagerVisibility(trackerData);

    expect(trackerData.villagers["seridia" as VillagerId].visibility).toStrictEqual({
      questId: "breaking_the_final_seal",
      type: "questCompleted",
    });
  });

  it("gates Saturday Market vendors in their respective waves", () => {
    const trackerData = makeTrackerData({
      villagers: {
        stillwell: { birthday: { day: 1, season: "spring" }, name: "Stillwell" },
        taliferro: { birthday: { day: 1, season: "spring" }, name: "Taliferro" },
        wheedle: { birthday: { day: 1, season: "spring" }, name: "Wheedle" },
        zorel: { birthday: { day: 1, season: "spring" }, name: "Zorel" },
      },
    });
    stampVillagerVisibility(trackerData);

    expect(trackerData.villagers["taliferro" as VillagerId].visibility).toStrictEqual({
      questId: "upgrade_the_saturday_market",
      type: "questCompleted",
    });
    expect(trackerData.villagers["wheedle" as VillagerId].visibility).toStrictEqual({
      questId: "upgrade_the_saturday_market",
      type: "questCompleted",
    });
    expect(trackerData.villagers["stillwell" as VillagerId].visibility).toStrictEqual({
      questId: "upgrade_the_saturday_market_plaza",
      type: "questCompleted",
    });
    expect(trackerData.villagers["zorel" as VillagerId].visibility).toStrictEqual({
      questId: "upgrade_the_saturday_market_plaza",
      type: "questCompleted",
    });
  });

  it("leaves regular Villagers without visibility", () => {
    const trackerData = makeTrackerData({
      villagers: {
        adeline: { birthday: { day: 1, season: "spring" }, name: "Adeline" },
        holt: { birthday: { day: 1, season: "spring" }, name: "Holt" },
      },
    });
    stampVillagerVisibility(trackerData);

    expect(trackerData.villagers["holt" as VillagerId].visibility).toBeUndefined();
    expect(trackerData.villagers["adeline" as VillagerId].visibility).toBeUndefined();
  });
});

describe(extractCategoryVisibility, () => {
  it("gates mission behind knowing Stillwell", () => {
    const result = extractCategoryVisibility();

    expect(result.mission).toStrictEqual({ type: "villagerKnown", villagerId: "stillwell" });
  });

  it("gates cooking behind knowing Taliferro", () => {
    const result = extractCategoryVisibility();

    expect(result.cooking).toStrictEqual({ type: "villagerKnown", villagerId: "taliferro" });
  });

  it("leaves story, heart, and fetch always visible", () => {
    const result = extractCategoryVisibility();

    expect(result.story).toStrictEqual({ type: "always" });
    expect(result.heart).toStrictEqual({ type: "always" });
    expect(result.fetch).toStrictEqual({ type: "always" });
  });

  it("gates crown behind Iron Star (renown level 40), per Ari.gml's crown cooldown", () => {
    expect(CROWN_QUEST_RENOWN_LEVEL).toBe(40);

    const result = extractCategoryVisibility();

    expect(result.crown).toStrictEqual({ level: 40, type: "renownLevel" });
  });

  it("omits the removed Dates checklist gate", () => {
    expect(extractCategoryVisibility()).not.toHaveProperty("dates");
  });
});

describe(extractFetchQuestVisibility, () => {
  it("resolves a request board requirement into questCompleted", () => {
    const fetchRequirements = {
      deliver_the_goods: { predicate: "completed_quest", value: "repair_the_bridge" },
    };
    const result = extractFetchQuestVisibility(fetchRequirements, emptyCutsceneMap);

    expect(result["deliver_the_goods" as QuestId]).toStrictEqual({
      questId: "repair_the_bridge",
      type: "questCompleted",
    });
  });

  it("resolves an unconstrained requirement to always", () => {
    const fetchRequirements = { open_fetch: { all: [] } };
    const result = extractFetchQuestVisibility(fetchRequirements, emptyCutsceneMap);

    expect(result["open_fetch" as QuestId]).toStrictEqual({ type: "always" });
  });
});

describe(extractHeartLevelChanges, () => {
  it("groups heart-level bumps by the quest the cutscene maps to", () => {
    const fiddle = makeFiddle({
      cutscenes: {
        break_water_seal: {
          heart_level_changes: [
            { heart_level: 2, npc_id: "caldarus" },
            { heart_level: 1, npc_id: "seridia" },
          ],
        },
      },
    });
    const cutsceneMap: CutsceneQuestMap = {
      break_water_seal: { phase: "completed", questId: "breaking_the_water_seal" as QuestId },
    };
    const result = extractHeartLevelChanges(fiddle, cutsceneMap);

    expect(result["breaking_the_water_seal" as QuestId]).toStrictEqual([
      { level: 2, villagerId: "caldarus" },
      { level: 1, villagerId: "seridia" },
    ]);
  });

  it("groups the final-seal heart bumps under their quest", () => {
    const fiddle = makeFiddle({
      cutscenes: {
        break_fire_seal: {
          heart_level_changes: [
            { heart_level: 6, npc_id: "caldarus" },
            { heart_level: 6, npc_id: "seridia" },
          ],
        },
      },
    });
    const cutsceneMap: CutsceneQuestMap = {
      break_fire_seal: { phase: "completed", questId: "breaking_the_final_seal" as QuestId },
    };
    const result = extractHeartLevelChanges(fiddle, cutsceneMap);

    expect(result["breaking_the_final_seal" as QuestId]).toStrictEqual([
      { level: 6, villagerId: "caldarus" },
      { level: 6, villagerId: "seridia" },
    ]);
  });

  it("skips cutscenes with empty heart_level_changes", () => {
    const fiddle = makeFiddle({
      cutscenes: { default: { heart_level_changes: [] } },
    });
    const result = extractHeartLevelChanges(fiddle, emptyCutsceneMap);

    expect(result).toStrictEqual({});
  });

  it("skips cutscenes that don't map to a quest", () => {
    const fiddle = makeFiddle({
      cutscenes: {
        unmapped_cutscene: { heart_level_changes: [{ heart_level: 1, npc_id: "holt" }] },
      },
    });
    const result = extractHeartLevelChanges(fiddle, emptyCutsceneMap);

    expect(result).toStrictEqual({});
  });
});

describe("assignEntityVisibility — Almanac sections", () => {
  it("gates Song Crystals on completing the vendor introductions", () => {
    const trackerData = makeTrackerData({
      almanac: { crops: { items: [] }, song_crystal: { items: [] } },
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.almanac).toStrictEqual({
      crops: { items: [] },
      song_crystal: {
        items: [],
        visibility: { questId: "meet_the_new_vendors", type: "questCompleted" },
      },
    });
  });

  it("rejects a missing Almanac section with a reviewed gate", () => {
    const trackerData = makeTrackerData({ almanac: { renamed_song_crystal: { items: [] } } });

    expect(() => {
      assignEntityVisibility(trackerData, makeFiddle({}), {
        cutsceneMap: emptyCutsceneMap,
        questChains: makeQuestChains({}),
      });
    }).toThrow(/missing Almanac section "song_crystal"/iu);
  });
});

describe("assignEntityVisibility: items: secret areas", () => {
  it.each([
    ["bell_tower_f2", "repair_the_bell_tower"],
    ["beach_secret", "breaking_the_fire_seal"],
  ])("gates the %s chest independently of other sources", (locationId, questId) => {
    const source = { locationId, type: "secret_chest" };
    const trackerData = makeTrackerData({
      items: {
        alternate: { sources: [{ type: "default" }, source] },
        chest_only: { sources: [source] },
      },
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    const gate = { questId, type: "questCompleted" };
    const alternate = trackerData.items["alternate" as ItemId];
    const chestOnly = trackerData.items["chest_only" as ItemId];

    expect(alternate.visibility).toBeUndefined();
    expect(alternate.sources[1]).toStrictEqual({ ...source, visibility: gate });
    expect(chestOnly.visibility).toStrictEqual(gate);
  });

  it("rejects a secret chest without a reviewed location gate", () => {
    const trackerData = makeTrackerData({
      items: { unknown: { sources: [{ locationId: "unknown_room", type: "secret_chest" }] } },
    });

    expect(() => {
      assignEntityVisibility(trackerData, makeFiddle({}), {
        cutsceneMap: emptyCutsceneMap,
        questChains: makeQuestChains({}),
      });
    }).toThrow(/secret chest.*unknown_room/iu);
  });

  it.each([
    ["stone_refinery", "stone_refinery"],
    ["dragon_forge", "find_the_magic_key"],
  ])("keeps the recipe and production source behind the %s unlock", (stationId, unlockQuestId) => {
    const source = { recipeId: "product", type: "recipe" };
    const trackerData = makeTrackerData({
      items: {
        alternate: { sources: [{ type: "default" }, source] },
        product: { sources: [source] },
      },
      recipes: { product: { sources: [{ type: "default" }], stationId } },
      stations: { [stationId]: { unlockQuestId } },
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    const gate = { stationId, type: "station" };
    const recipeGate = { recipeId: "product", type: "recipeVisible" };

    expect(trackerData.recipes["product" as RecipeId].visibility).toStrictEqual(gate);
    expect(trackerData.items["product" as ItemId].visibility).toStrictEqual(recipeGate);

    const alternate = trackerData.items["alternate" as ItemId];

    expect(alternate.visibility).toBeUndefined();
    expect(alternate.sources[1]).toHaveProperty("visibility", recipeGate);
  });
});

describe("assignEntityVisibility: items: inline sources", () => {
  it("leaves a non-gated item always visible", () => {
    const trackerData = makeTrackerData({
      items: {
        seed_turnip: {
          category: "seeds",
          name: "Turnip Seed",
          sources: [{ type: "default" }],
        },
      },
      stores: { general: { name: "General Store" } },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.items["seed_turnip" as ItemId].visibility).toBeUndefined();
  });

  it("derives item visibility from inline acquisition sources", () => {
    const trackerData = makeTrackerData({
      items: {
        fancy_seed: {
          category: "seeds",
          name: "Fancy Seed",
          sources: [{ storeId: "general", type: "store" }],
        },
      },
      stores: {
        general: {
          name: "General Store",
          visibility: { questId: "repair_the_general_store" as QuestId, type: "questCompleted" },
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.items["fancy_seed" as ItemId].visibility).toStrictEqual({
      state: "completed",
      storeId: "general",
      type: "storeUnlock",
    });
  });

  it("joins multiple inline acquisition sources with OR for item visibility", () => {
    const trackerData = makeTrackerData({
      items: {
        dual_source_item: {
          category: "other",
          name: "Dual Source Item",
          sources: [
            { storeId: "general", type: "store" },
            { questId: "find_the_thing" as QuestId, trigger: "completion", type: "quest" },
          ],
        },
      },
      stores: {
        general: {
          name: "General Store",
          visibility: { questId: "repair_the_general_store" as QuestId, type: "questCompleted" },
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.items["dual_source_item" as ItemId].visibility).toStrictEqual({
      conditions: [
        { state: "completed", storeId: "general", type: "storeUnlock" },
        { questId: "find_the_thing", type: "questCompleted" },
      ],
      type: "or",
    });
  });
});

describe("assignEntityVisibility: items: composed source gates", () => {
  it("joins a store gate & supported stock availability with AND", () => {
    const trackerData = makeTrackerData({
      items: {
        gated_stock: {
          category: "other",
          name: "Gated Stock",
          sources: [
            {
              availability: { level: 15, skillId: "woodcrafting", type: "skillLevel" },
              storeId: "carpenter",
              type: "store",
            },
          ],
        },
      },
      stores: {
        carpenter: {
          name: "Carpenter",
          visibility: { questId: "upgrade_the_carpenters_shop", type: "questCompleted" },
        },
      },
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    const item = trackerData.items["gated_stock" as ItemId];

    expect(item.visibility).toStrictEqual({
      conditions: [
        { state: "completed", storeId: "carpenter", type: "storeUnlock" },
        { level: 15, skillId: "woodcrafting", type: "skillLevel" },
      ],
      type: "and",
    });
    expect(item.sources[0]).toMatchObject({
      visibility: {
        conditions: [
          { state: "available", storeId: "carpenter", type: "storeUnlock" },
          { level: 15, skillId: "woodcrafting", type: "skillLevel" },
        ],
        type: "and",
      },
    });
  });

  it("joins alternative acquisition paths with OR after composing each source", () => {
    const trackerData = makeTrackerData({
      items: {
        alternative_paths: {
          category: "other",
          name: "Alternative Paths",
          sources: [
            {
              availability: { perkId: "heavy_duty", type: "perkUnlocked" },
              storeId: "carpenter",
              type: "store",
            },
            { type: "forage" },
          ],
        },
      },
      stores: {
        carpenter: {
          name: "Carpenter",
          visibility: { questId: "upgrade_the_carpenters_shop", type: "questCompleted" },
        },
      },
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.items["alternative_paths" as ItemId].visibility).toBeUndefined();
  });

  it("does not mutate a source object shared by two fixtures", () => {
    const shared: Source = { storeId: "general" as StoreId, type: "store" };
    const first = makeTrackerData({
      items: {
        first: {
          category: "other",
          name: "First",
          sources: [shared],
        },
      },
    });
    const second = makeTrackerData({
      items: {
        second: {
          category: "other",
          name: "Second",
          sources: [shared],
        },
      },
    });

    assignEntityVisibility(first, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    assignEntityVisibility(second, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(shared).not.toHaveProperty("visibility");
    expect(first.items["first" as ItemId].sources[0]).not.toBe(shared);
    expect(second.items["second" as ItemId].sources[0]).not.toBe(shared);
  });
});

describe("assignEntityVisibility: items: reviewed overrides", () => {
  it("projects the reviewed Void Herb quest gate into entity visibility", () => {
    const trackerData = makeTrackerData({
      items: {
        void_herb: {
          category: "other",
          name: "Void Herb",
          sources: [
            {
              availability: {
                questId: "find_the_magic_key",
                state: "completed",
                type: "quest",
              },
              locationIds: ["mines"],
              type: "forage",
            },
          ],
        },
      },
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.items["void_herb" as ItemId].visibility).toStrictEqual({
      questId: "find_the_magic_key",
      type: "questCompleted",
    });
  });
});

describe("assignEntityVisibility: recipes: availability & perk gates", () => {
  it("projects supported recipe-source availability", () => {
    const trackerData = makeTrackerData({
      recipes: {
        expert_dish: {
          name: "Expert Dish",
          sources: [
            {
              availability: { level: 30, skillId: "cooking", type: "skillLevel" },
              type: "forage",
            },
          ],
        },
      },
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    const recipe = trackerData.recipes["expert_dish" as RecipeId];

    expect(recipe.visibility).toStrictEqual({ level: 30, skillId: "cooking", type: "skillLevel" });
    expect(recipe.sources[0]).toMatchObject({
      visibility: { level: 30, skillId: "cooking", type: "skillLevel" },
    });
  });

  it("gates a perk-sourced recipe on the perk and its source on the perk tier", () => {
    const trackerData = makeTrackerData({
      recipes: {
        stew: {
          name: "Test Recipe",
          sources: [{ perkId: "taste_maker" as PerkId, type: "perk" }],
        },
      },
      skills: {
        cooking: {
          name: "Cooking",
          perkTiers: [{}, {}, { taste_maker: { name: "Taste Maker" } }, {}, {}],
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["stew" as RecipeId];

    expect(recipe.visibility).toStrictEqual({ perkId: "taste_maker", type: "perkUnlocked" });

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source).not.toHaveProperty("stockGate");
    expect(source.visibility).toStrictEqual({
      perkId: "taste_maker",
      type: "perkTierReached",
    });
  });

  it("references the store’s unlock quest with distinct entity and source thresholds", () => {
    const trackerData = makeTrackerData({
      recipes: {
        stairs: {
          name: "Test Recipe",
          sources: [{ storeId: "carpenter" as StoreId, type: "store" }],
        },
      },
      stores: {
        carpenter: {
          name: "Carpenter",
          visibility: { questId: "upgrade_the_carpenters_shop" as QuestId, type: "questCompleted" },
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["stairs" as RecipeId];

    expect(recipe.visibility).toStrictEqual({
      state: "completed",
      storeId: "carpenter",
      type: "storeUnlock",
    });

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source).not.toHaveProperty("stockGate");
    expect(source.visibility).toStrictEqual({
      state: "available",
      storeId: "carpenter",
      type: "storeUnlock",
    });
  });
});

describe("assignEntityVisibility: recipes: default, quest, & chest sources", () => {
  it("leaves a default recipe always visible", () => {
    const trackerData = makeTrackerData({
      recipes: {
        basic_dish: {
          name: "Test Recipe",
          sources: [{ type: "default" }],
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["basic_dish" as RecipeId];

    expect(recipe.visibility).toBeUndefined();
    expect(recipe.sources[0]).toStrictEqual({ type: "default" });
  });

  it("gives a quest-sourced recipe entity questCompleted and source questAvailable", () => {
    const trackerData = makeTrackerData({
      recipes: {
        scroll_of_the_sword: {
          name: "Test Recipe",
          sources: [
            {
              questId: "the_final_showdown" as QuestId,
              questType: "story_quests" as never,
              type: "quest",
            },
          ],
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["scroll_of_the_sword" as RecipeId];

    expect(recipe.visibility).toStrictEqual({
      questId: "the_final_showdown",
      type: "questCompleted",
    });

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source).not.toHaveProperty("stockGate");
    expect(source.visibility).toStrictEqual({
      questId: "the_final_showdown",
      type: "questAvailable",
    });
  });

  it("gates a chest source on reaching the biome and its recipe on the biome and perk", () => {
    const trackerData = makeTrackerData({
      mines: {
        biomes: [
          { floors: { end: 20, start: 1 }, id: "upper_mines" as never, name: "Upper Mines" },
        ],
        maxFloors: 100,
        spells: {},
      },
      recipes: {
        crystal_lamp: {
          name: "Test Recipe",
          sources: [
            {
              biomeId: "upper_mines" as never,
              perkId: "taste_maker" as PerkId,
              type: "mines_chest",
            },
          ],
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["crystal_lamp" as RecipeId];

    expect(recipe.visibility).toStrictEqual({
      conditions: [
        { biomeId: "upper_mines", type: "biomeReached" },
        { perkId: "taste_maker", type: "perkUnlocked" },
      ],
      type: "and",
    });

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source).not.toHaveProperty("stockGate");
    expect(source.visibility).toStrictEqual({ biomeId: "upper_mines", type: "biomeReached" });
  });
});

describe("assignEntityVisibility: recipes: museum & store sources", () => {
  it("leaves a museum_donation source's entity and source both always", () => {
    const trackerData = makeTrackerData({
      recipes: {
        set_reward: {
          name: "Test Recipe",
          sources: [{ setCount: 1, type: "museum_donation", wingId: "wing_a" as never }],
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["set_reward" as RecipeId];

    expect(recipe.visibility).toBeUndefined();

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source.visibility).toBeUndefined();
  });

  it("treats scroll_bundle sources the same as store sources", () => {
    const trackerData = makeTrackerData({
      recipes: {
        bundle_recipe: {
          name: "Test Recipe",
          sources: [
            {
              bundleItemId: "void_set_scroll_bundle" as ItemId,
              storeId: "zorel" as StoreId,
              type: "scroll_bundle",
            },
          ],
        },
      },
    });
    trackerData.stores = {
      ...trackerData.stores,
      ["zorel" as StoreId]: {
        name: "Zorel",
        visibility: {
          questId: "upgrade_the_saturday_market_plaza" as QuestId,
          type: "questCompleted",
        },
      },
    };
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["bundle_recipe" as RecipeId];

    expect(recipe.visibility).toStrictEqual({
      state: "completed",
      storeId: "zorel",
      type: "storeUnlock",
    });

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source).not.toHaveProperty("stockGate");
    expect(source.visibility).toStrictEqual({
      state: "available",
      storeId: "zorel",
      type: "storeUnlock",
    });
  });

  it("keeps a starter-store recipe's entity condition as questCompleted while the source becomes questAvailable", () => {
    const trackerData = makeTrackerData({
      recipes: {
        general_dish: {
          name: "Test Recipe",
          sources: [
            {
              stockGate: {
                questId: "repair_the_general_store" as QuestId,
                type: "questCompleted",
              },
              storeId: "general" as StoreId,
              type: "store",
            },
          ],
        },
      },
    });
    trackerData.stores = {
      ...trackerData.stores,
      ["general" as StoreId]: { name: "General" },
    };
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["general_dish" as RecipeId];

    expect(recipe.visibility).toStrictEqual({
      questId: "repair_the_general_store",
      type: "questCompleted",
    });

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source).not.toHaveProperty("stockGate");
    expect(source.visibility).toStrictEqual({
      questId: "repair_the_general_store",
      type: "questAvailable",
    });
  });
});

describe("assignEntityVisibility: recipes: store prerequisites: perk-locked stock", () => {
  it("composes the store gate and stock gate for a perk-locked store recipe (perk gate dropped)", () => {
    const trackerData = makeTrackerData({
      recipes: {
        espresso: {
          name: "Test Recipe",
          sources: [
            {
              stockGate: {
                questId: "repair_the_general_store" as QuestId,
                type: "questCompleted",
              },
              storeId: "darcy" as StoreId,
              type: "store",
            },
          ],
        },
      },
    });
    trackerData.stores = {
      ...trackerData.stores,
      ["darcy" as StoreId]: {
        name: "Darcy",
        visibility: { questId: "repair_the_bridge" as QuestId, type: "questCompleted" },
      },
    };
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["espresso" as RecipeId];

    expect(recipe.visibility).toStrictEqual({
      conditions: [
        { state: "completed", storeId: "darcy", type: "storeUnlock" },
        { questId: "repair_the_general_store", type: "questCompleted" },
      ],
      type: "and",
    });

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source).not.toHaveProperty("stockGate");
    expect(source.visibility).toStrictEqual({
      conditions: [
        { state: "available", storeId: "darcy", type: "storeUnlock" },
        { questId: "repair_the_general_store", type: "questAvailable" },
      ],
      type: "and",
    });
  });
});

describe("assignEntityVisibility: recipes: store prerequisites: nested stock gates", () => {
  it("only converts the nested questCompleted leaf to questAvailable in an and(questCompleted, skillLevel) stock gate", () => {
    const trackerData = makeTrackerData({
      recipes: {
        and_gated_dish: {
          name: "Test Recipe",
          sources: [
            {
              stockGate: {
                conditions: [
                  { questId: "repair_the_general_store" as QuestId, type: "questCompleted" },
                  { level: 10, skillId: "cooking" as SkillId, type: "skillLevel" },
                ],
                type: "and",
              },
              storeId: "general" as StoreId,
              type: "store",
            },
          ],
        },
      },
    });
    trackerData.stores = {
      ...trackerData.stores,
      ["general" as StoreId]: { name: "General" },
    };
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["and_gated_dish" as RecipeId];

    expect(recipe.visibility).toStrictEqual({
      conditions: [
        { questId: "repair_the_general_store", type: "questCompleted" },
        { level: 10, skillId: "cooking", type: "skillLevel" },
      ],
      type: "and",
    });

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source).not.toHaveProperty("stockGate");
    expect(source.visibility).toStrictEqual({
      conditions: [
        { questId: "repair_the_general_store", type: "questAvailable" },
        { level: 10, skillId: "cooking", type: "skillLevel" },
      ],
      type: "and",
    });
  });

  it("only converts the nested questCompleted leaf to questAvailable in an or(questCompleted, mineFloor) stock gate", () => {
    const trackerData = makeTrackerData({
      recipes: {
        or_gated_dish: {
          name: "Test Recipe",
          sources: [
            {
              stockGate: {
                conditions: [
                  { questId: "repair_the_general_store" as QuestId, type: "questCompleted" },
                  { floor: 5, type: "mineFloor" },
                ],
                type: "or",
              },
              storeId: "general" as StoreId,
              type: "store",
            },
          ],
        },
      },
    });
    trackerData.stores = {
      ...trackerData.stores,
      ["general" as StoreId]: { name: "General" },
    };
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["or_gated_dish" as RecipeId];

    expect(recipe.visibility).toStrictEqual({
      conditions: [
        { questId: "repair_the_general_store", type: "questCompleted" },
        { floor: 5, type: "mineFloor" },
      ],
      type: "or",
    });

    const [source] = recipe.sources;
    assertSourceWithDetails(source);

    expect(source).not.toHaveProperty("stockGate");
    expect(source.visibility).toStrictEqual({
      conditions: [
        { questId: "repair_the_general_store", type: "questAvailable" },
        { floor: 5, type: "mineFloor" },
      ],
      type: "or",
    });
  });
});

describe("assignEntityVisibility: recipes: alternative sources", () => {
  it("takes the weakest (or-combined) condition across multiple sources", () => {
    const trackerData = makeTrackerData({
      recipes: {
        multi_source: {
          name: "Test Recipe",
          sources: [
            { type: "default" },
            { questId: "some_quest" as QuestId, questType: "story_quests" as never, type: "quest" },
          ],
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const recipe = trackerData.recipes["multi_source" as RecipeId];

    expect(recipe.visibility).toBeUndefined();
  });
});

// Perk visibility is now inferred from skill tier levels at the app layer,
// no longer stamped by assignEntityVisibility.

describe("assignEntityVisibility — animals", () => {
  it("gates barn animals behind repair_haydens_barn", () => {
    const trackerData = makeTrackerData({
      animals: {
        horse: {
          cosmetics: {},
          name: "Horse",
          variantTiers: [],
        },
      },
    });
    const fiddle = makeFiddle({
      ranching: {
        animals: { horse: { core: { requirements: { repaired_haydens_farm: true } } } },
      },
    });
    assignEntityVisibility(trackerData, fiddle, {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.animals["horse" as AnimalId].visibility).toStrictEqual({
      questId: "repair_haydens_barn",
      type: "questCompleted",
    });
  });

  it("leaves starting animals always visible", () => {
    const trackerData = makeTrackerData({
      animals: { chicken: { cosmetics: {}, name: "Chicken", variantTiers: [] } },
    });
    const fiddle = makeFiddle({ ranching: { animals: { chicken: { core: {} } } } });
    assignEntityVisibility(trackerData, fiddle, {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.animals["chicken" as AnimalId].visibility).toBeUndefined();
  });
});

describe("assignEntityVisibility — cosmetics", () => {
  it("derives cosmetic visibility from inline acquisition sources", () => {
    const trackerData = makeTrackerData({
      cosmetics: {
        fancy_hat: {
          name: "Fancy Hat",
          slot: "head",
          sources: [{ storeId: "wheedle", type: "store" }],
        },
      },
      stores: {
        wheedle: {
          name: "Wheedle",
          visibility: { questId: "upgrade_the_saturday_market" as QuestId, type: "questCompleted" },
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.cosmetics["fancy_hat" as CosmeticId].visibility).toStrictEqual({
      state: "completed",
      storeId: "wheedle",
      type: "storeUnlock",
    });
  });

  it("projects supported cosmetic-source availability", () => {
    const trackerData = makeTrackerData({
      cosmetics: {
        veteran_hat: {
          name: "Veteran Hat",
          slot: "head",
          sources: [
            {
              availability: { level: 30, skillId: "combat", type: "skillLevel" },
              type: "forage",
            },
          ],
        },
      },
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    const cosmetic = trackerData.cosmetics["veteran_hat" as CosmeticId];

    expect(cosmetic.visibility).toStrictEqual({ level: 30, skillId: "combat", type: "skillLevel" });
    expect(cosmetic.sources[0]).toMatchObject({
      visibility: { level: 30, skillId: "combat", type: "skillLevel" },
    });
  });
});

describe("assignEntityVisibility — spells", () => {
  it("maps a spell to the tablet quest chain via the cutscene-quest map", () => {
    const trackerData = makeTrackerData({
      mines: { biomes: [], spells: { summon_rain: { name: "Summon Rain" } } },
    });
    const fiddle = makeFiddle({
      cutscenes: { post_water_seal: { spell_to_unlock: "summon_rain" } },
    });
    const cutsceneMap: CutsceneQuestMap = {
      post_water_seal: { phase: "completed", questId: "the_water_tablet" as QuestId },
    };
    assignEntityVisibility(trackerData, fiddle, { cutsceneMap, questChains: makeQuestChains({}) });

    expect(trackerData.mines.spells["summon_rain" as SpellId].visibility).toStrictEqual({
      questId: "the_water_tablet",
      type: "questCompleted",
    });
  });

  it("gates Full Restore with a direct Mines floor source", () => {
    const trackerData = makeTrackerData({
      mines: { spells: { full_restore: { name: "Full Restore", sources: [] } } },
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    const spell = trackerData.mines.spells["full_restore" as SpellId];

    expect(spell.visibility).toStrictEqual({ floor: 10, type: "mineFloor" });
    expect(spell.sources).toStrictEqual([
      {
        floor: 10,
        type: "mine_floor",
        visibility: { floor: 10, type: "mineFloor" },
      },
    ]);
  });
});

describe("assignEntityVisibility: quests: quest types", () => {
  it("gates a heart quest on its villager, its own heart threshold, and the prerequisite quest", () => {
    const trackerData = makeTrackerData({
      quests: { heart: { bird_song: { name: "Bird Song" } } },
    });
    const questChains = makeQuestChains({
      heart: {
        ryis: [
          { heartLevel: 2, questId: "bird_song_prereq" as QuestId },
          {
            heartLevel: 4,
            prerequisiteQuest: "bird_song_prereq" as QuestId,
            questId: "bird_song" as QuestId,
          },
        ],
      } as never,
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains,
    });

    expect(trackerData.quests.heart["bird_song" as QuestId].visibility).toStrictEqual({
      conditions: [
        { type: "villagerKnown", villagerId: "ryis" },
        { questId: "bird_song", type: "heartQuestLevel", villagerId: "ryis" },
        { questId: "bird_song_prereq", type: "questCompleted" },
      ],
      type: "and",
    });
  });

  it("references the crown category gate alongside the prior quest", () => {
    const trackerData = makeTrackerData({
      quests: {
        crown: {
          first_crown_quest: { name: "First" },
          second_crown_quest: { name: "Second" },
        },
      },
    });
    const questChains = makeQuestChains({
      crown: ["first_crown_quest", "second_crown_quest"] as never,
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains,
    });

    expect(trackerData.quests.crown["first_crown_quest" as QuestId].visibility).toStrictEqual({
      questType: "crown",
      type: "questCategoryVisible",
    });
    expect(trackerData.quests.crown["second_crown_quest" as QuestId].visibility).toStrictEqual({
      conditions: [
        { questType: "crown", type: "questCategoryVisible" },
        { questId: "first_crown_quest", type: "questCompleted" },
      ],
      type: "and",
    });
  });

  it("resolves a fetch quest's request board requirement", () => {
    const trackerData = makeTrackerData({
      quests: { fetch: { deliver_the_goods: { name: "Deliver the Goods", villager: "holt" } } },
    });
    const questChains = makeQuestChains({
      fetch: {
        deliver_the_goods: { predicate: "completed_quest", value: "repair_the_bridge" },
      } as never,
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains,
    });

    expect(trackerData.quests.fetch["deliver_the_goods" as QuestId].visibility).toStrictEqual({
      questId: "repair_the_bridge",
      type: "questCompleted",
    });
  });

  it("leaves a story quest without prerequisites always visible", () => {
    const trackerData = makeTrackerData({
      quests: { story: { crafting_tutorial: { name: "Crafting Tutorial" } } },
    });
    const questChains = makeQuestChains({
      story: { crafting_tutorial: { prerequisites: [] } } as never,
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains,
    });

    expect(trackerData.quests.story["crafting_tutorial" as QuestId].visibility).toBeUndefined();
  });

  it("gates a story quest behind its prerequisite", () => {
    const trackerData = makeTrackerData({
      quests: { story: { repair_the_mill: { name: "Repair the Mill" } } },
    });
    const questChains = makeQuestChains({
      story: { repair_the_mill: { prerequisites: ["prior_quest" as QuestId] } } as never,
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains,
    });

    expect(trackerData.quests.story["repair_the_mill" as QuestId].visibility).toStrictEqual({
      questId: "prior_quest",
      type: "questCompleted",
    });
  });
});

const rankThresholds = (starts: number[], start: number, index: number) => ({
  levels: { end: (starts.at(index + 1) ?? start + 1) - 1, start },
});

const expectedRankGate = (id: string, gate: { questId: string; type: string }) =>
  id === "ruby"
    ? {
        conditions: [{ questId: "prior_quest", type: "questCompleted" }, gate],
        type: "and",
      }
    : gate;

describe("assignEntityVisibility: quests: rank boundaries", () => {
  it("reveals rank quests at the preceding rank while retaining other prerequisites", () => {
    const starts = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    const ids = [
      "copper",
      "ruby",
      "iron",
      "sapphire",
      "silver",
      "emerald",
      "gold",
      "diamond",
      "mistril",
    ];
    const story = Object.fromEntries(
      ids.map((id, index) => [`reach_${id}`, { sources: [], townRankLevel: starts[index + 2] }]),
    );
    const trackerData = makeTrackerData({
      quests: { story },
      renown: {
        rewards: [],
        townRanks: starts.map((start, index) => rankThresholds(starts, start, index)),
      },
    });
    const questChains = makeQuestChains({
      story: { reach_ruby: { prerequisites: ["prior_quest" as QuestId] } } as never,
    });

    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains,
    });

    expect(Object.keys(trackerData.quests.story)).toHaveLength(9);

    for (const id of ids) {
      const gate = { questId: `reach_${id}`, type: "previousTownRank" };

      expect(trackerData.quests.story[`reach_${id}` as QuestId].visibility).toStrictEqual(
        expectedRankGate(id, gate),
      );
    }
  });

  it("references the preceding rank even when rank widths differ", () => {
    const trackerData = makeTrackerData({
      quests: { story: { rank_quest: { sources: [], townRankLevel: 20 } } },
      renown: {
        rewards: [],
        townRanks: [
          { levels: { end: 6, start: 0 } },
          { levels: { end: 19, start: 7 } },
          { levels: { end: 20, start: 20 } },
        ],
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.quests.story["rank_quest" as QuestId].visibility).toStrictEqual({
      questId: "rank_quest",
      type: "previousTownRank",
    });
  });

  it.each([0, 15])("rejects a rank quest with no preceding rank at level %i", (level) => {
    const trackerData = makeTrackerData({
      quests: { story: { rank_quest: { sources: [], townRankLevel: level } } },
      renown: {
        rewards: [],
        townRanks: [{ levels: { end: 9, start: 0 } }, { levels: { end: 19, start: 10 } }],
      },
    });

    expect(() => {
      assignEntityVisibility(trackerData, makeFiddle({}), {
        cutsceneMap: emptyCutsceneMap,
        questChains: makeQuestChains({}),
      });
    }).toThrow(/rank_quest.*preceding.*rank/u);
  });
});

describe("assignEntityVisibility — mount appearances", () => {
  it("hides every other appearance until the Mistmare itself is revealed", () => {
    const trackerData = makeTrackerData({
      mount: {
        appearances: {
          giant_chicken_gold: {
            sources: [{ type: "chicken_statue", unlockCondition: "breed_all_chicken_tiers" }],
          },
          mistmare: {
            sources: [{ cost: 100, questId: "find_the_weathervane", type: "horse_statue" }],
          },
        },
        perks: {},
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });
    const gate = { questId: "find_the_weathervane", type: "questAvailable" };

    expect(trackerData.mount.appearances["mistmare" as MountAppearanceId].visibility).toStrictEqual(
      gate,
    );
    expect(
      trackerData.mount.appearances["giant_chicken_gold" as MountAppearanceId].visibility,
    ).toStrictEqual({ mountAppearanceId: "mistmare", type: "mountVisible" });
  });

  it("hides the Mistmare's perks until the Mistmare itself is revealed", () => {
    const trackerData = makeTrackerData({
      mount: {
        appearances: {
          mistmare: {
            sources: [{ cost: 100, questId: "find_the_weathervane", type: "horse_statue" }],
          },
        },
        perks: {
          horsepower: {
            sources: [{ cost: 200, mountAppearanceId: "mistmare", type: "horse_statue" }],
          },
        },
      },
    });
    assignEntityVisibility(trackerData, makeFiddle({}), {
      cutsceneMap: emptyCutsceneMap,
      questChains: makeQuestChains({}),
    });

    expect(trackerData.mount.perks["horsepower" as PerkId].visibility).toStrictEqual({
      mountAppearanceId: "mistmare",
      type: "mountVisible",
    });
  });
});
