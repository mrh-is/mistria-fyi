import { describe, expect, it } from "vitest";

import { deepMerge } from "#lib/test-utils/deep-partial.js";
import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import type {
  ActivityId,
  AnimalId,
  DateId,
  FestivalId,
  ItemId,
  LocationId,
  MinesBiomeId,
  MonsterId,
  MountAppearanceId,
  MuseumWingId,
  PerkId,
  QuestId,
  QuestType,
  RecipeId,
  SkillId,
  StationId,
  StoreId,
  TreasureChestTierId,
  VillagerId,
  WaterType,
} from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import { buildSourceSegments } from "./source-segments.js";
import { buildBiomeLabel, buildPerkLabel, formatDateLabel } from "./source-segments/labels.js";
import type { SegmentLookups } from "./source-segments/segments.js";
import { buildStoreQualifier } from "./source-segments/store-qualifier.js";

const BASE_LOOKUPS: SegmentLookups = {
  animalNames: {},
  biomes: [
    {
      floors: { end: 19, start: 1 },
      id: "upper_mines" as MinesBiomeId,
      name: "Upper Mines",
    },
    {
      floors: { end: 39, start: 20 },
      id: "tide_caverns" as MinesBiomeId,
      name: "The Tide Caverns",
    },
    {
      floors: { end: 59, start: 40 },
      id: "deep_earth" as MinesBiomeId,
      name: "Deep Earth",
    },
  ],
  categoryVisibility: {},
  dateNames: { ["park" as DateId]: "Park Date" },
  entityVisibility: undefined,
  festivals: {},
  itemNames: {},
  itemVisibility: {},
  locale: "en",
  locationNames: {},
  monsterNames: {},
  mountNames: { ["mistmare" as MountAppearanceId]: "Mistmare" },
  museumWingNames: {},
  perkTierLevels: [1, 5, 10, 15, 20],
  perks: {
    ["taste_maker" as PerkId]: {
      name: "Taste Maker",
      skillId: "cooking" as SkillId,
      tier: 1,
    },
  },
  questNames: {},
  questTypes: {},
  questVillagerIds: {},
  recipeNames: {},
  recipeStations: {},
  seasonNames: { fall: "Fall", spring: "Spring", summer: "Summer", winter: "Winter" },
  skillNames: { ["cooking" as SkillId]: "Cooking" },
  stationNames: {},
  storeVisibility: {},
  stores: {
    ["general" as StoreId]: {
      name: "General Store",
      upgradeAction: "repair",
    },
    ["inn" as StoreId]: { name: "Sleeping Dragon Inn" },
  },
  treasureChestTiers: {},
  villagerNames: {},
  villagerVisibility: {},
  waterNames: {},
};

describe(buildPerkLabel, () => {
  it("creates conditional node with skill name and tier always visible", () => {
    const result = buildPerkLabel("taste_maker" as PerkId, BASE_LOOKUPS);

    expect(result).toStrictEqual([
      {
        condition: { level: 1, skillId: "cooking", type: "skillLevel" },
        spoilered: ["the ", { spoilered: true }, " perk (Cooking tier 1)"],
        unspoilered: ["the Taste Maker perk (Cooking tier 1)"],
      },
    ]);
  });

  it("uses the final tier threshold for a tier-five perk", () => {
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      perks: {
        ...BASE_LOOKUPS.perks,
        ["master_chef" as PerkId]: {
          name: "Master Chef",
          skillId: "cooking" as SkillId,
          tier: 5,
        },
      },
    };

    expect(buildPerkLabel("master_chef" as PerkId, lookups)).toStrictEqual([
      {
        condition: { level: 20, skillId: "cooking", type: "skillLevel" },
        spoilered: ["the ", { spoilered: true }, " perk (Cooking tier 5)"],
        unspoilered: ["the Master Chef perk (Cooking tier 5)"],
      },
    ]);
  });
});

describe(buildBiomeLabel, () => {
  it("creates conditional node with floor range spoilered", () => {
    const result = buildBiomeLabel("tide_caverns" as MinesBiomeId, BASE_LOOKUPS);

    expect(result).toStrictEqual([
      {
        condition: { floor: 20, type: "mineFloor" },
        spoilered: [
          { spoilered: true },
          " (Mines floors ",
          { spoilered: true },
          "–",
          { spoilered: true },
          ")",
        ],
        unspoilered: ["the Tide Caverns (Mines floors 20–39)"],
      },
    ]);
  });
});

const STORE_LOOKUPS: SegmentLookups = {
  ...BASE_LOOKUPS,
  perks: {
    ...BASE_LOOKUPS.perks,
    ["taste_maker" as PerkId]: {
      name: "Taste Maker",
      skillId: "cooking" as SkillId,
      tier: 1,
    },
  },
  questNames: { ["stock_the_pantry" as QuestId]: "Stock the Pantry" },
  skillNames: {
    ...BASE_LOOKUPS.skillNames,
    ["woodcrafting" as SkillId]: "Woodcrafting",
  },
  villagerNames: { ["juniper" as VillagerId]: "Juniper" },
};

describe("buildStoreQualifier: store gates & upgrade verbs", () => {
  it("returns undefined when visibility is always", () => {
    expect(
      buildStoreQualifier(
        { storeId: "inn" as StoreId, type: "store", visibility: { type: "always" } },
        BASE_LOOKUPS,
      ),
    ).toBeUndefined();
  });

  it("returns undefined when visibility is undefined", () => {
    expect(
      buildStoreQualifier({ storeId: "inn" as StoreId, type: "store" }, BASE_LOOKUPS),
    ).toBeUndefined();
  });

  it("uses upgradeAction from store record", () => {
    const vis = { questId: "repair_the_general_store" as QuestId, type: "questAvailable" as const };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      storeVisibility: {
        ["general" as StoreId]: {
          questId: "repair_the_general_store" as QuestId,
          type: "questCompleted",
        },
      },
    };
    const result = buildStoreQualifier(
      { storeId: "general" as StoreId, type: "store", visibility: vis },
      lookups,
    );

    expect(result).toStrictEqual({
      condition: vis,
      spoilered: [{ spoilered: true }],
      unspoilered: ["after repairing"],
    });
  });

  it("defaults to upgrading when no upgradeAction", () => {
    const vis = { questId: "repair_the_inn" as QuestId, type: "questAvailable" as const };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      storeVisibility: {
        ["inn" as StoreId]: {
          questId: "repair_the_inn" as QuestId,
          type: "questCompleted",
        },
      },
    };
    const result = buildStoreQualifier(
      { storeId: "inn" as StoreId, type: "store", visibility: vis },
      lookups,
    );

    expect(result).toMatchObject({
      unspoilered: ["after upgrading"],
    });
  });

  it("does not repeat a stock quest that is also the store gate", () => {
    const questId = "repair_the_general_store" as QuestId;
    const source: Source = {
      availability: { questId, state: "completed", type: "quest" },
      storeId: "general" as StoreId,
      type: "store",
      visibility: { questId, type: "questAvailable" },
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      storeVisibility: {
        ["general" as StoreId]: { questId, type: "questCompleted" },
      },
    };

    expect(buildStoreQualifier(source, lookups)).toStrictEqual({
      condition: source.visibility,
      spoilered: [{ spoilered: true }],
      unspoilered: ["after repairing"],
    });
  });
});

describe("buildStoreQualifier: stock qualifiers", () => {
  it.each([
    [
      { perkId: "taste_maker", type: "perkUnlocked" },
      { perkId: "taste_maker", type: "perkUnlocked" },
      "with the Taste Maker perk (Cooking tier 1)",
    ],
    [
      { level: 15, skillId: "woodcrafting", type: "skillLevel" },
      { level: 15, skillId: "woodcrafting", type: "skillLevel" },
      "at Woodcrafting level 15",
    ],
    [
      { floor: 40, type: "mineFloor" },
      { floor: 40, type: "mineFloor" },
      "after reaching Mines floor 40",
    ],
    [
      { level: 4, type: "heartLevel", villagerId: "juniper" },
      { level: 4, type: "heartLevel", villagerId: "juniper" },
      "at 4 hearts with Juniper",
    ],
    [
      { questId: "stock_the_pantry", state: "completed", type: "quest" },
      { questId: "stock_the_pantry", type: "questAvailable" },
      "after completing Stock the Pantry",
    ],
    [
      { questId: "stock_the_pantry", state: "available", type: "quest" },
      { questId: "stock_the_pantry", type: "questAvailable" },
      "once Stock the Pantry is available",
    ],
  ] as const)("renders stock availability %#", (availability, visibility, unspoilered) => {
    const source: Source = {
      availability: availability as AvailabilityCondition,
      storeId: "general" as StoreId,
      type: "store",
      visibility: visibility as unknown as VisibilityCondition,
    };

    expect(buildStoreQualifier(source, STORE_LOOKUPS)).toStrictEqual({
      condition: source.visibility,
      spoilered: [{ spoilered: true }],
      unspoilered: [unspoilered],
    });
  });

  it("renders every supported all branch in traversal order", () => {
    const source: Source = {
      availability: {
        conditions: [
          { floor: 40, type: "mineFloor" },
          { level: 15, skillId: "woodcrafting" as SkillId, type: "skillLevel" },
        ],
        type: "all",
      },
      storeId: "general" as StoreId,
      type: "store",
      visibility: { floor: 40, type: "mineFloor" },
    };

    expect(buildStoreQualifier(source, STORE_LOOKUPS)).toMatchObject({
      spoilered: [{ spoilered: true }, " and ", { spoilered: true }],
      unspoilered: ["after reaching Mines floor 40 and at Woodcrafting level 15"],
    });
  });

  it("groups a fully supported any condition", () => {
    const source: Source = {
      availability: {
        conditions: [
          { floor: 40, type: "mineFloor" },
          { level: 15, skillId: "woodcrafting" as SkillId, type: "skillLevel" },
        ],
        type: "any",
      },
      storeId: "general" as StoreId,
      type: "store",
      visibility: { floor: 40, type: "mineFloor" },
    };

    expect(buildStoreQualifier(source, STORE_LOOKUPS)).toMatchObject({
      unspoilered: ["after one of: reaching Mines floor 40 or Woodcrafting level 15"],
    });
  });

  it("omits an any condition containing an unsupported branch", () => {
    const source: Source = {
      availability: {
        conditions: [
          { floor: 40, type: "mineFloor" },
          { predicate: "native_flag", type: "gamePredicate", value: true },
        ],
        type: "any",
      },
      storeId: "general" as StoreId,
      type: "store",
      visibility: { type: "always" },
    };

    expect(buildStoreQualifier(source, STORE_LOOKUPS)).toBeUndefined();
  });

  it.each([
    { seasons: ["spring"], type: "season" },
    { type: "weather", weathers: ["sunny"] },
    { end: 1800, start: 600, type: "time" },
    { condition: { type: "always" }, type: "not" },
    { predicate: "native_flag", type: "gamePredicate", value: true },
  ] as const)("omits unsupported stock qualifier %#", (availability) => {
    const source: Source = {
      availability: availability as AvailabilityCondition,
      storeId: "general" as StoreId,
      type: "store",
      visibility: { type: "always" },
    };

    expect(buildStoreQualifier(source, STORE_LOOKUPS)).toBeUndefined();
  });
});

describe(formatDateLabel, () => {
  it("formats as Season day", () => {
    expect(
      formatDateLabel("winter", 3, { locale: "en", seasonNames: BASE_LOOKUPS.seasonNames }),
    ).toBe("Winter 3");
    expect(
      formatDateLabel("fall", 10, { locale: "en", seasonNames: BASE_LOOKUPS.seasonNames }),
    ).toBe("Fall 10");
  });
});

describe("buildSourceSegments: simple types: foraging, ranks, & statues", () => {
  it("renders reviewed Void Herb foraging throughout the Mines", () => {
    const source: Source = {
      availability: {
        questId: "find_the_magic_key" as QuestId,
        state: "completed",
        type: "quest",
      },
      locationIds: ["mines" as LocationId],
      type: "forage",
    };
    const lookups: SegmentLookups = { ...BASE_LOOKUPS, locationNames: { mines: "Mines" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Forage at Mines"]);
  });

  it("default", () => {
    const source: Source = { type: "default" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual(["Available from the start"]);
  });

  it("renown", () => {
    const source: Source = { level: 3, type: "renown" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Get the town rank to level 3",
    ]);
  });

  it("floor in the Mines", () => {
    const source: Source = { floor: 10, type: "mine_floor" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual(["Reach Mines floor 10"]);
  });

  it("museum donation", () => {
    const source: Source = {
      setCount: 3,
      type: "museum_donation",
      wingId: "archaeology" as MuseumWingId,
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      museumWingNames: { archaeology: "Archaeology" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Complete 3 sets in the Archaeology wing",
    ]);
  });

  it("chicken statue", () => {
    const source: Source = {
      cost: 10,
      type: "chicken_statue",
    };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Obtain from the Chicken Statue (10 beads)",
    ]);
  });

  it("chicken statue unlock reward", () => {
    const source: Source = {
      type: "chicken_statue",
      unlockCondition: "breed_all_chicken_tiers",
    };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Obtain from the Chicken Statue after breeding every chicken tier",
    ]);
  });

  it("horse statue mount perk, bought once the player has the mount", () => {
    const source: Source = {
      cost: 200,
      mountAppearanceId: "mistmare" as MountAppearanceId,
      type: "horse_statue",
    };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Buy at the Horse Statue (200 essence) once you have the Mistmare",
    ]);
  });
});

describe("buildSourceSegments: simple types: wells, chests, & upgrades", () => {
  it("wishing well", () => {
    const source: Source = {
      cost: 500,
      type: "wishing_well",
    };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Obtain from the Wishing Well (500t)",
    ]);
  });

  it("treasure chest", () => {
    const source: Source = {
      tier: "gold" as TreasureChestTierId,
      type: "treasure_chest",
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      treasureChestTiers: { ["gold" as TreasureChestTierId]: { name: "Golden Treasure Box" } },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Fish up a Golden Treasure Box"]);
  });

  it("lost and found", () => {
    const source: Source = { type: "lost_and_found" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Obtain from the Lost and Found chest",
    ]);
  });

  it("secret chest", () => {
    const source: Source = { locationId: "beach_secret" as LocationId, type: "secret_chest" };
    const lookups = { ...BASE_LOOKUPS, locationNames: { beach_secret: "Beach Cave" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Find in the Gold Treasure Chest in the Beach Cave",
    ]);
  });

  it("covers the secret chest location until its unlock quest is complete", () => {
    const visibility = {
      questId: "repair_the_bell_tower" as QuestId,
      type: "questCompleted",
    } as const;
    const source: Source = {
      locationId: "bell_tower_f2" as LocationId,
      type: "secret_chest",
      visibility,
    };
    const lookups = { ...BASE_LOOKUPS, locationNames: { bell_tower_f2: "Bell Tower" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      { condition: visibility, unspoilered: ["Find in the Gold Treasure Chest in the Bell Tower"] },
    ]);
  });

  it("upgrade — stairs", () => {
    const source: Source = {
      storeId: "carpenter" as StoreId,
      type: "upgrade",
      upgradeId: "stairs",
    };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Upgrade your home a fourth time",
    ]);
  });

  it("upgrade — farm_bridge", () => {
    const source: Source = {
      storeId: "carpenter" as StoreId,
      type: "upgrade",
      upgradeId: "farm_bridge",
    };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual(["Expand your farm"]);
  });

  it("engagement", () => {
    const source: Source = { type: "engagement" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Receive from Elsie after getting to 10 hearts with a dateable villager",
    ]);
  });
});

describe("buildSourceSegments — store", () => {
  it("store with non-always storeVisibility", () => {
    const lookups = {
      ...BASE_LOOKUPS,
      storeVisibility: {
        darcy: { questId: "repair_the_bridge" as QuestId, type: "questCompleted" as const },
      },
      stores: { ...BASE_LOOKUPS.stores, darcy: { name: "Darcy's Stall" } },
    };
    const source: Source = { storeId: "darcy" as StoreId, type: "store" };
    const result = buildSourceSegments(source, lookups);

    expect(result).toStrictEqual([
      "Purchase from ",
      {
        condition: { questId: "repair_the_bridge", type: "questCompleted" },
        unspoilered: ["Darcy's Stall"],
      },
    ]);
  });

  it("store with visibility qualifier", () => {
    const vis = { questId: "repair_the_inn" as QuestId, type: "questAvailable" as const };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      storeVisibility: {
        ["inn" as StoreId]: {
          questId: "repair_the_inn" as QuestId,
          type: "questCompleted",
        },
      },
    };
    const source: Source = {
      storeId: "inn" as StoreId,
      type: "store",
      visibility: vis,
    };
    const result = buildSourceSegments(source, lookups);

    expect(result).toStrictEqual([
      "Purchase from ",
      {
        condition: { questId: "repair_the_inn", type: "questCompleted" },
        unspoilered: ["the Sleeping Dragon Inn"],
      },
      " (",
      {
        condition: vis,
        spoilered: [{ spoilered: true }],
        unspoilered: ["after upgrading"],
      },
      ")",
    ]);
  });
});

describe("buildSourceSegments — scroll_bundle", () => {
  it("uses recipe visibility for the bundle and source visibility for the qualifier", () => {
    const sourceVisibility = {
      questId: "repair_the_general_store" as QuestId,
      type: "questAvailable" as const,
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      entityVisibility: {
        questId: "repair_the_general_store" as QuestId,
        type: "questCompleted",
      },
      itemNames: { ["fall_crop_sign_scroll_bundle" as ItemId]: "Fall Crop Sign Scroll Bundle" },
      storeVisibility: {
        ["general" as StoreId]: {
          questId: "repair_the_general_store" as QuestId,
          type: "questCompleted",
        },
      },
    };
    const source: Source = {
      bundleItemId: "fall_crop_sign_scroll_bundle" as ItemId,
      storeId: "general" as StoreId,
      type: "scroll_bundle",
      visibility: sourceVisibility,
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Purchase the ",
      {
        condition: { questId: "repair_the_general_store", type: "questCompleted" },
        unspoilered: ["Fall Crop Sign Scroll Bundle"],
      },
      " from ",
      {
        condition: { questId: "repair_the_general_store", type: "questCompleted" },
        unspoilered: ["the General Store"],
      },
      " (",
      {
        condition: sourceVisibility,
        spoilered: [{ spoilered: true }],
        unspoilered: ["after repairing"],
      },
      ")",
    ]);
  });
});

describe("buildSourceSegments — letter and perk", () => {
  it("names a birthday letter explicitly", () => {
    expect(
      buildSourceSegments(
        { letterId: "birthday_gift", trigger: "birthday", type: "letter" },
        BASE_LOOKUPS,
      ),
    ).toStrictEqual(["Receive in a birthday letter"]);
  });

  it("gates a shipped item name with item visibility", () => {
    const crystal_berries = "crystal_berries" as ItemId;
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      itemNames: { [crystal_berries]: "Crystal Berries" },
      itemVisibility: {
        [crystal_berries]: { floor: 40, type: "mineFloor" },
      },
    };
    const source: Source = {
      triggerItemId: crystal_berries,
      type: "ship_item",
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Receive in a letter after shipping ",
      { condition: { floor: 40, type: "mineFloor" }, unspoilered: ["a Crystal Berries"] },
    ]);
  });

  it("gates a donated item name with item visibility", () => {
    const cave_kelp = "cave_kelp" as ItemId;
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      itemNames: { [cave_kelp]: "Cave Kelp" },
      itemVisibility: { [cave_kelp]: { floor: 20, type: "mineFloor" } },
    };
    const source: Source = {
      triggerItemId: cave_kelp,
      type: "donate_item",
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Receive in a letter after donating ",
      { condition: { floor: 20, type: "mineFloor" }, unspoilered: ["a Cave Kelp"] },
    ]);
  });

  it("renders a reached-date trigger without spoilering", () => {
    const source: Source = {
      triggerDate: { day: 3, season: "winter" },
      type: "reach_day",
    };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Receive in a letter after reaching Winter 3",
    ]);
  });

  it("reads a festival letter's date from the festival without changing the label", () => {
    const source: Source = { festivalId: "shooting_star" as FestivalId, type: "reach_day" };
    const lookups = {
      ...BASE_LOOKUPS,
      festivals: {
        shooting_star: {
          date: { day: 28, season: "summer" as const },
          name: "Shooting Star Festival",
        },
      },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Receive in a letter after reaching Summer 28",
    ]);
  });

  it("builds the perk grammar for a perk source", () => {
    const source: Source = { perkId: "taste_maker" as PerkId, type: "perk" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)[0]).toBe("Unlock ");
  });
});

describe("buildSourceSegments — festival", () => {
  it("includes the festival store, name, and required date", () => {
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      festivals: {
        ["harvest" as FestivalId]: { date: { day: 10, season: "fall" }, name: "Harvest Festival" },
      },
      stores: { ["nora_souvenir_stall" as StoreId]: { name: "Souvenir Stall" } },
    };
    const source: Source = {
      festivalId: "harvest" as FestivalId,
      storeId: "nora_souvenir_stall" as StoreId,
      type: "festival",
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Purchase from Souvenir Stall at the Harvest Festival (Fall 10)",
    ]);
  });
});

describe("buildSourceSegments — mines_chest (worked example: Chickpea Curry)", () => {
  it("matches spec worked example", () => {
    const source: Source = {
      biomeId: "tide_caverns" as MinesBiomeId,
      perkId: "taste_maker" as PerkId,
      type: "mines_chest",
    };
    const result = buildSourceSegments(source, BASE_LOOKUPS);

    expect(result).toStrictEqual([
      "Find in a Treasure Chest in ",
      {
        condition: { floor: 20, type: "mineFloor" },
        spoilered: [
          { spoilered: true },
          " (Mines floors ",
          { spoilered: true },
          "–",
          { spoilered: true },
          ")",
        ],
        unspoilered: ["the Tide Caverns (Mines floors 20–39)"],
      },
      ", with ",
      {
        condition: { level: 1, skillId: "cooking", type: "skillLevel" },
        spoilered: ["the ", { spoilered: true }, " perk (Cooking tier 1)"],
        unspoilered: ["the Taste Maker perk (Cooking tier 1)"],
      },
    ]);
  });
});

describe("buildSourceSegments — mines_dig_site (worked example: Stalactite Arch)", () => {
  it("wraps in mechanic gate", () => {
    const lookups = {
      ...BASE_LOOKUPS,
      perks: {
        ...BASE_LOOKUPS.perks,
        natural_beauty: {
          name: "Natural Beauty",
          skillId: "archaeology",
          tier: 3,
          visibility: { level: 10, skillId: "archaeology" as SkillId, type: "skillLevel" as const },
        },
      },
      skillNames: { ...BASE_LOOKUPS.skillNames, archaeology: "Archaeology" },
    };
    const source: Source = {
      biomeId: "deep_earth" as MinesBiomeId,
      perkId: "natural_beauty" as PerkId,
      type: "mines_dig_site",
    };
    const result = buildSourceSegments(source, lookups);

    expect(result).toHaveLength(1);

    const [outer] = result;

    expect(outer).toMatchObject({
      condition: { perkId: "natural_beauty", type: "perkUnlocked" },
    });
  });
});

describe("buildSourceSegments: quest types: story, heart, crown, & fetch quests", () => {
  it("story quest with visibility gate", () => {
    const lookups = {
      ...BASE_LOOKUPS,
      questNames: { unusual_seed: "The Unusual Seed" },
    };
    const source: Source = {
      questId: "unusual_seed" as QuestId,
      questType: "story" as QuestType,
      trigger: "completion",
      type: "quest",
      visibility: { questId: "unusual_seed" as QuestId, type: "questAvailable" },
    };
    const result = buildSourceSegments(source, lookups);

    expect(result).toStrictEqual([
      "Complete the ",
      {
        condition: { questId: "unusual_seed", type: "questAvailable" },
        unspoilered: ["Unusual Seed"],
      },
      " quest",
    ]);
  });

  it("heart quest with Villager and quest name independently gated", () => {
    const lookups = {
      ...BASE_LOOKUPS,
      questNames: { tall_dark: "Tall, Dark and Mysterious" },
      questVillagerIds: { tall_dark: "balor" as VillagerId },
      villagerNames: { balor: "Balor" },
      villagerVisibility: {
        balor: { questId: "repair_the_bridge" as QuestId, type: "questCompleted" as const },
      },
    };
    const source: Source = {
      questId: "tall_dark" as QuestId,
      questType: "heart" as QuestType,
      trigger: "completion",
      type: "quest",
      visibility: { questId: "tall_dark" as QuestId, type: "questAvailable" },
    };
    const result = buildSourceSegments(source, lookups);

    expect(result).toStrictEqual([
      "Complete ",
      {
        condition: { questId: "repair_the_bridge", type: "questCompleted" },
        unspoilered: ["Balor"],
      },
      "’s ",
      {
        condition: { questId: "tall_dark", type: "questAvailable" },
        unspoilered: ["Tall, Dark and Mysterious"],
      },
      " quest",
    ]);
  });

  it("crown quest gated behind renown", () => {
    const lookups = deepMerge(BASE_LOOKUPS, {
      categoryVisibility: { crown: { level: 20, type: "renownLevel" as const } },
      questNames: { ["crown_crops" as QuestId]: "Crown Request: Crops" },
    });
    const source: Source = {
      questId: "crown_crops" as QuestId,
      questType: "crown" as QuestType,
      trigger: "completion",
      type: "quest",
      visibility: { questId: "crown_crops" as QuestId, type: "questAvailable" },
    };
    const result = buildSourceSegments(source, lookups);

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      condition: { level: 20, type: "renownLevel" },
    });
  });

  it("fetch quest gates Villager and requested item independently", () => {
    const source: Source = {
      questId: "request_for_berries" as QuestId,
      questType: "fetch" as QuestType,
      requestedItemId: "wild_berries" as ItemId,
      trigger: "completion",
      type: "quest",
      visibility: { questId: "request_for_berries" as QuestId, type: "questAvailable" },
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      itemNames: { ["wild_berries" as ItemId]: "Wild Berries" },
      questVillagerIds: { ["request_for_berries" as QuestId]: "eiland" as VillagerId },
      villagerNames: { ["eiland" as VillagerId]: "Eiland" },
      villagerVisibility: { ["eiland" as VillagerId]: { type: "always" } },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Complete Eiland’s request for ",
      {
        condition: { questId: "request_for_berries", type: "questAvailable" },
        unspoilered: ["Wild Berries"],
      },
    ]);
  });
});

describe("buildSourceSegments: quest types: challenges & missions", () => {
  it("wraps cooking challenges in their category gate", () => {
    const source: Source = {
      challengeRecipeId: "crispy_fried_earthshroom" as RecipeId,
      questId: "tali_earthshroom" as QuestId,
      questType: "cooking" as QuestType,
      trigger: "completion",
      type: "quest",
      visibility: { questId: "tali_earthshroom" as QuestId, type: "questAvailable" },
    };
    const lookups = deepMerge(BASE_LOOKUPS, {
      categoryVisibility: {
        cooking: { type: "villagerKnown", villagerId: "taliferro" },
      },
      recipeNames: { ["crispy_fried_earthshroom" as RecipeId]: "Crispy Fried Earthshroom" },
    });

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      {
        condition: { type: "villagerKnown", villagerId: "taliferro" },
        unspoilered: [
          "Complete the ",
          {
            condition: { questId: "tali_earthshroom", type: "questAvailable" },
            unspoilered: ["Crispy Fried Earthshroom"],
          },
          " cooking challenge",
        ],
      },
    ]);
  });

  it("wraps mission quests in their category gate", () => {
    const source: Source = {
      questId: "lost_relic" as QuestId,
      questType: "cooking" as QuestType,
      trigger: "completion",
      type: "quest",
      visibility: { questId: "lost_relic" as QuestId, type: "questAvailable" },
    };
    const lookups = deepMerge(BASE_LOOKUPS, {
      categoryVisibility: {
        cooking: { type: "villagerKnown", villagerId: "stillwell" },
      },
      questNames: { ["lost_relic" as QuestId]: "Lost Relic" },
    });

    expect(buildSourceSegments(source, lookups)[0]).toMatchObject({
      condition: { type: "villagerKnown", villagerId: "stillwell" },
    });
  });
});

describe("buildSourceSegments: item & cosmetic source types: animals, artifacts, bugs, & crops", () => {
  it("describes the shared animal feeding reward", () => {
    const lookups = deepMerge(BASE_LOOKUPS, {
      perks: {
        ["currency_of_care" as PerkId]: { name: "Currency Of Care" },
      },
    });

    expect(buildSourceSegments({ type: "animal_product" }, lookups)).toStrictEqual([
      "Give your pet a treat, or feed crops to a farm animal with the Currency Of Care perk",
    ]);
  });

  it("animal_product with known animal name", () => {
    const source: Source = { animalId: "alpaca" as AnimalId, type: "animal_product" };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      animalNames: { ["alpaca" as AnimalId]: "Alpaca" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Collect from Alpaca"]);
  });

  it("animal_product throws for an animal with no name", () => {
    const source: Source = { animalId: "dairy_cow" as AnimalId, type: "animal_product" };

    expect(() => buildSourceSegments(source, BASE_LOOKUPS)).toThrow(
      'No "animalNames" entry for id "dairy_cow"',
    );
  });

  it("artifact_dig with locations", () => {
    const source: Source = {
      locationIds: ["narrows" as LocationId, "eastern_road" as LocationId],
      type: "artifact_dig",
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      locationNames: { eastern_road: "Eastern Road", narrows: "Narrows" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Dig up at Narrows or Eastern Road",
    ]);
  });

  it("artifact_dig without locations", () => {
    const source: Source = { type: "artifact_dig" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Dig up at an artifact dig site",
    ]);
  });

  it("artifact_replicator", () => {
    const source: Source = {
      originalItemId: "ancient_vase" as ItemId,
      type: "artifact_replicator",
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      itemNames: { ["ancient_vase" as ItemId]: "Ancient Vase" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Replicate from Ancient Vase"]);
  });

  it("bug_catch with locations", () => {
    const source: Source = {
      locationIds: ["narrows" as LocationId, "eastern_road" as LocationId],
      type: "bug_catch",
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      locationNames: { eastern_road: "Eastern Road", narrows: "Narrows" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Catch at Narrows or Eastern Road",
    ]);
  });

  it("bug_catch without locations", () => {
    const source: Source = { type: "bug_catch" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual(["Catch"]);
  });

  it("crop from seed", () => {
    const source: Source = {
      seedItemId: "turnip_seeds" as ItemId,
      type: "crop",
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      itemNames: { ["turnip_seeds" as ItemId]: "Turnip Seeds" },
    };
    const result = buildSourceSegments(source, lookups);

    expect(result[0]).toContain("Grow");
    expect(result).toStrictEqual(["Grow from Turnip Seeds"]);
  });

  it("distinguishes greenhouse growing from seasonal growing", () => {
    const source: Source = {
      greenhouse: true,
      seedItemId: "seed_carrot" as ItemId,
      type: "crop",
    };

    expect(
      buildSourceSegments(source, {
        ...BASE_LOOKUPS,
        itemNames: { ["seed_carrot" as ItemId]: "Carrot Seeds" },
      }),
    ).toStrictEqual(["Grow in the greenhouse from Carrot Seeds"]);
  });
});

describe("buildSourceSegments: item & cosmetic source types: dates & cutscenes", () => {
  it("date", () => {
    const source: Source = { dateId: "date_1" as DateId, type: "date" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual(["Receive on a date"]);
  });

  it("date_inspiration with known item name", () => {
    const source: Source = { itemId: "inn_menu" as ItemId, type: "date_inspiration" };
    const lookups = { ...BASE_LOOKUPS, itemNames: { inn_menu: "Inn Menu" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Find the Inn Menu"]);
  });

  it("date_inspiration_drop names the location & the date it unlocks", () => {
    const source: Source = {
      activity: "dig_site",
      dateId: "park" as DateId,
      locationId: "eastern_road" as LocationId,
      type: "date_inspiration_drop",
    };
    const lookups = { ...BASE_LOOKUPS, locationNames: { eastern_road: "the Eastern Road" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Chance to dig up at dig sites on the Eastern Road after unlocking any date, until you unlock the Park Date",
    ]);
  });

  it("date_inspiration_drop from Mines chests needs no location", () => {
    const source: Source = {
      activity: "mines_chest",
      dateId: "park" as DateId,
      type: "date_inspiration_drop",
    };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Chance to find in Mines chests after unlocking any date, until you unlock the Park Date",
    ]);
  });

  it("date_inspiration_drop throws for a date with no name", () => {
    const source: Source = {
      activity: "mines_chest",
      dateId: "gem_cutting" as DateId,
      type: "date_inspiration_drop",
    };

    expect(() => buildSourceSegments(source, BASE_LOOKUPS)).toThrow(
      'No "dateNames" entry for id "gem_cutting"',
    );
  });

  it("cutscene names the villager in the dating tutorial", () => {
    const source: Source = { cutsceneId: "elsie_dating_tutorial", type: "cutscene" };
    const lookups = { ...BASE_LOOKUPS, villagerNames: { ["elsie" as VillagerId]: "Elsie" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Receive during Elsie’s dating tutorial",
    ]);
  });

  it("cutscene for the Great Bird", () => {
    const source: Source = { cutsceneId: "great_bird_0", type: "cutscene" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Receive in a cutscene after you marry",
    ]);
  });

  it("date_inspiration throws for an item with no name", () => {
    const source: Source = { itemId: "fancy_seashell" as ItemId, type: "date_inspiration" };

    expect(() => buildSourceSegments(source, BASE_LOOKUPS)).toThrow(
      'No "itemNames" entry for id "fancy_seashell"',
    );
  });
});

describe("buildSourceSegments: item & cosmetic source types: water, equipment, festivals, & foraging", () => {
  it("dive with water types", () => {
    const source: Source = { type: "dive", waterTypes: ["ocean" as WaterType] };
    const lookups: SegmentLookups = { ...BASE_LOOKUPS, waterNames: { ocean: "Ocean" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Dive in Ocean"]);
  });

  it("dive without water types", () => {
    const source: Source = { type: "dive" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual(["Dive"]);
  });

  it("equipment", () => {
    const source: Source = { itemId: "fishing_rod" as ItemId, type: "equipment" };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      itemNames: { ["fishing_rod" as ItemId]: "Fishing Rod" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Use Fishing Rod"]);
  });

  it("festival_activity", () => {
    const source: Source = {
      activityId: "harvest_race" as ActivityId,
      festivalId: "harvest_festival" as FestivalId,
      type: "festival_activity",
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      festivals: {
        ["harvest_festival" as FestivalId]: {
          date: { day: 10, season: "fall" },
          name: "Harvest Festival",
        },
      },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Participate in an activity at the Harvest Festival",
    ]);
  });

  it("fish with water types", () => {
    const source: Source = { type: "fish", waterTypes: ["river" as WaterType] };
    const lookups: SegmentLookups = { ...BASE_LOOKUPS, waterNames: { river: "River" } };
    const result = buildSourceSegments(source, lookups);

    expect(result[0]).toContain("Catch");
    expect(result).toStrictEqual(["Catch in River"]);
  });

  it("fish without water types", () => {
    const source: Source = { type: "fish" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual(["Catch while fishing"]);
  });

  it("fish_trap", () => {
    const source: Source = {
      baitItemIds: ["fish_bait_common" as ItemId],
      type: "fish_trap",
    };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Catch in a fish trap (requires bait)",
    ]);
  });

  it("forage with locations", () => {
    const source: Source = {
      locationIds: ["narrows" as LocationId],
      type: "forage",
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      locationNames: { narrows: "Narrows" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Forage at Narrows"]);
  });

  it("forage without locations", () => {
    const source: Source = { type: "forage" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual(["Forage in the wild"]);
  });
});

describe("buildSourceSegments: item & cosmetic source types: mines, perks, & proposals", () => {
  it("mine wraps biome label", () => {
    const source: Source = { biomeId: "upper_mines" as MinesBiomeId, type: "mine" };
    const result = buildSourceSegments(source, BASE_LOOKUPS);

    expect(result[0]).toBe("Mine in ");
    expect(result[1]).toMatchObject({
      condition: { floor: 1, type: "mineFloor" },
      unspoilered: ["the Upper Mines (Mines floors 1–19)"],
    });
  });

  it("monster", () => {
    const source: Source = { monsterId: "slime" as MonsterId, type: "monster" };
    const lookups: SegmentLookups = { ...BASE_LOOKUPS, monsterNames: { slime: "Slime" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Dropped by Slime"]);
  });

  it("monster_feed", () => {
    const source: Source = { monsterId: "slime" as MonsterId, type: "monster_feed" };
    const lookups: SegmentLookups = { ...BASE_LOOKUPS, monsterNames: { slime: "Slime" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Feed Slime"]);
  });

  it("perk_drop", () => {
    const source: Source = {
      activity: "crop_harvest",
      perkId: "taste_maker" as PerkId,
      type: "perk_drop",
    };
    const result = buildSourceSegments(source, BASE_LOOKUPS);

    expect(result[0]).toBe("Random drop with ");
    expect(result[1]).toMatchObject({ unspoilered: ["the Taste Maker perk (Cooking tier 1)"] });
  });

  it("proposal", () => {
    const source: Source = { type: "proposal", villagerId: "elsie" as VillagerId };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      villagerNames: { elsie: "Elsie" } as Record<VillagerId, string>,
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Propose to Elsie"]);
  });
});

describe("buildSourceSegments: item & cosmetic source types: crafting, upgrades, & weddings", () => {
  it("recipe", () => {
    const source: Source = {
      recipeId: "iron_ingot" as RecipeId,
      type: "recipe",
    };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      recipeNames: { iron_ingot: "Iron Ingot" } as Record<RecipeId, string>,
      recipeStations: { ["iron_ingot" as RecipeId]: "dragon_forge" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      "Craft at Dragon Forge via Iron Ingot",
    ]);
  });

  it("ritual_chamber", () => {
    const source: Source = { perkId: "taste_maker" as PerkId, type: "ritual_chamber" };
    const result = buildSourceSegments(source, BASE_LOOKUPS);

    expect(result[0]).toBe("Craft at the Ritual Chamber with ");
    expect(result[1]).toMatchObject({ unspoilered: ["the Taste Maker perk (Cooking tier 1)"] });
  });

  it("station", () => {
    const source: Source = { stationId: "forge" as StationId, type: "station" };
    const lookups: SegmentLookups = { ...BASE_LOOKUPS, stationNames: { forge: "Forge" } };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Process at Forge"]);
  });

  it("covers a locked production source even when its item is visible", () => {
    const recipeId = "essence_stone_giant" as RecipeId;
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      recipeNames: { [recipeId]: "Giant Essence Stone" },
      recipeStations: { [recipeId]: "stone_refinery" },
    };
    const condition = { stationId: "stone_refinery", type: "station" } as const;

    expect(
      buildSourceSegments({ recipeId, type: "recipe", visibility: condition }, lookups),
    ).toStrictEqual([
      { condition, unspoilered: ["Craft at Stone Refinery via Giant Essence Stone"] },
    ]);
  });

  it("tree", () => {
    const source: Source = { saplingItemId: "apple_sapling" as ItemId, type: "tree" };
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      itemNames: { ["apple_sapling" as ItemId]: "Apple Sapling" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual(["Harvest from Apple Sapling"]);
  });

  it("wedding", () => {
    const source: Source = { type: "wedding" };

    expect(buildSourceSegments(source, BASE_LOOKUPS)).toStrictEqual([
      "Receive after getting married",
    ]);
  });
});

const FR_LOOKUPS: SegmentLookups = {
  ...BASE_LOOKUPS,
  biomes: [
    { floors: { end: 39, start: 20 }, id: "tide_caverns" as MinesBiomeId, name: "Mines marines" },
  ],
  locale: "fr",
  stores: { ["general" as StoreId]: { name: "Magasin général" } },
  treasureChestTiers: { ["gold" as TreasureChestTierId]: { name: "Coffre au trésor en or" } },
};

describe("buildSourceSegments: localized rendering: articles, floor ranges, & gated segments", () => {
  it("drops English articles from store & chest names outside English", () => {
    expect(
      buildSourceSegments({ storeId: "general" as StoreId, type: "store" }, FR_LOOKUPS),
    ).toStrictEqual(["Acheter à\u00A0: Magasin général"]);
    expect(
      buildSourceSegments(
        { tier: "gold" as TreasureChestTierId, type: "treasure_chest" },
        FR_LOOKUPS,
      ),
    ).toStrictEqual(["Pêcher\u00A0: Coffre au trésor en or"]);
  });

  it("renders the biome label with the locale's floor range & spoilering", () => {
    expect(buildBiomeLabel("tide_caverns" as MinesBiomeId, FR_LOOKUPS)).toStrictEqual([
      {
        condition: { floor: 20, type: "mineFloor" },
        spoilered: [
          { spoilered: true },
          " (étages ",
          { spoilered: true },
          " à ",
          { spoilered: true },
          " des mines)",
        ],
        unspoilered: ["Mines marines (étages 20 à 39 des mines)"],
      },
    ]);
  });

  it("joins alternatives with the locale's disjunction", () => {
    const lookups: SegmentLookups = {
      ...FR_LOOKUPS,
      waterNames: { ocean: "Mer", pond: "Étang", river: "Rivière" },
    };

    expect(
      buildSourceSegments(
        {
          type: "fish",
          waterTypes: ["pond" as WaterType, "river" as WaterType, "ocean" as WaterType],
        },
        lookups,
      ),
    ).toStrictEqual(["Pêcher\u00A0: Étang, Rivière ou Mer"]);
  });

  it("places gated segments where the locale's word order puts them", () => {
    const lookups: SegmentLookups = {
      ...BASE_LOOKUPS,
      itemNames: { ["wild_berries" as ItemId]: "野いちご" },
      locale: "ja",
      questVillagerIds: { ["request_for_berries" as QuestId]: "eiland" as VillagerId },
      villagerNames: { ["eiland" as VillagerId]: "エイランド" },
      villagerVisibility: {
        ["eiland" as VillagerId]: {
          questId: "repair_the_bridge" as QuestId,
          type: "questCompleted",
        },
      },
    };
    const source: Source = {
      questId: "request_for_berries" as QuestId,
      questType: "fetch" as QuestType,
      requestedItemId: "wild_berries" as ItemId,
      trigger: "completion",
      type: "quest",
      visibility: { questId: "request_for_berries" as QuestId, type: "questAvailable" },
    };

    expect(buildSourceSegments(source, lookups)).toStrictEqual([
      {
        condition: { questId: "repair_the_bridge", type: "questCompleted" },
        unspoilered: ["エイランド"],
      },
      "の依頼「",
      {
        condition: { questId: "request_for_berries", type: "questAvailable" },
        unspoilered: ["野いちご"],
      },
      "」を完了する",
    ]);
  });
});

describe("buildSourceSegments: localized rendering: store qualifiers & quest names", () => {
  it("places the store qualifier where the locale's word order puts it", () => {
    const questId = "repair_the_general_store" as QuestId;
    const source: Source = {
      availability: { floor: 20, type: "mineFloor" },
      storeId: "general" as StoreId,
      type: "store",
      visibility: {
        conditions: [
          { questId, type: "questCompleted" },
          { floor: 20, type: "mineFloor" },
        ],
        type: "and",
      },
    };
    const render = (locale: SegmentLookups["locale"], storeName: string) =>
      buildSourceSegments(source, {
        ...BASE_LOOKUPS,
        locale,
        storeVisibility: { ["general" as StoreId]: { questId, type: "questCompleted" } },
        stores: {
          ["general" as StoreId]: {
            name: storeName,
            upgradeAction: "repair",
          },
        },
      });
    const qualifier = (unspoilered: string, conjunction: string) => ({
      condition: source.visibility,
      spoilered: [{ spoilered: true }, conjunction, { spoilered: true }],
      unspoilered: [unspoilered],
    });
    const storeGate = (name: string) => ({
      condition: { questId, type: "questCompleted" },
      unspoilered: [name],
    });

    expect(render("en", "General Store")).toStrictEqual([
      "Purchase from ",
      storeGate("the General Store"),
      " (",
      qualifier("after repairing and after reaching Mines floor 20", " and "),
      ")",
    ]);
    expect(render("ja", "雑貨屋")).toStrictEqual([
      qualifier("修理後、鉱坑20階に到達した後", "、"),
      "、",
      storeGate("雑貨屋"),
      "で購入",
    ]);
  });

  it("strips each locale's crown request prefix", () => {
    const source: Source = {
      questId: "crown_crops" as QuestId,
      questType: "crown" as QuestType,
      trigger: "completion",
      type: "quest",
    };
    const render = (locale: SegmentLookups["locale"], name: string) =>
      buildSourceSegments(source, {
        ...BASE_LOOKUPS,
        locale,
        questNames: { ["crown_crops" as QuestId]: name },
      });

    expect(render("en", "Crown Request: Crops")).toStrictEqual([
      "Complete the Crown Request for Crops",
    ]);
    expect(render("ja", "ロイヤルリクエスト\n作物")).toStrictEqual([
      "ロイヤルリクエスト「作物」を完了する",
    ]);
    expect(render("fr", "Requête royale : récoltes")).toStrictEqual([
      "Terminer la requête royale\u00A0: récoltes",
    ]);
  });

  it("keeps the story quest's own article outside English", () => {
    const source: Source = {
      questId: "the_caldosian_vault" as QuestId,
      questType: "story" as QuestType,
      trigger: "completion",
      type: "quest",
    };
    const render = (locale: SegmentLookups["locale"], name: string) =>
      buildSourceSegments(source, {
        ...BASE_LOOKUPS,
        locale,
        questNames: { ["the_caldosian_vault" as QuestId]: name },
      });

    expect(render("en", "The Caldosian Vault")).toStrictEqual([
      "Complete the Caldosian Vault quest",
    ]);
    expect(render("fr", "La chambre forte caldosienne")).toStrictEqual([
      "Terminer la quête\u00A0: La chambre forte caldosienne",
    ]);
  });
});
