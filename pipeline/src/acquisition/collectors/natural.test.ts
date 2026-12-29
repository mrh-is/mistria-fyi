import { describe, expect, it } from "vitest";

import type { ItemId } from "#lib/types/tracker-data.js";

import { makeFiddle as makeFiddleBase } from "../../test-helpers.js";
import { SourceAccumulator } from "../source-accumulator.js";
import { buildBaitRanges, buildFishBiomeMap } from "./fish-sources.js";
import { collectNaturalSources } from "./natural.js";

const makeFiddle = (overrides: Record<string, unknown> = {}) =>
  makeFiddleBase({
    bugs: {},
    fish: {},
    forageables: {},
    items: {},
    monsters: {},
    ...overrides,
  });

const cropFixture = (prototype: unknown) =>
  makeFiddle({
    items: {
      other: {
        crops_and_forage: { seed_carrot: { crop_object: "carrot", tags: ["seed"] } },
      },
    },
    object_prototypes: { crop: { carrot: prototype } },
  });

describe(collectNaturalSources, () => {
  it("rejects mines forageables without a biome", () => {
    const fiddle = makeFiddle({
      items: { other: { materials: { mystery_herb: { tags: ["mines_forageable"] } } } },
    });

    expect(() => {
      collectNaturalSources(fiddle, new SourceAccumulator("items"));
    }).toThrow(/biome-less-forageable.*mystery_herb/u);
  });

  describe("fish", () => {
    it("adds a fish source with season, weather, time, and water type", () => {
      const fiddle = makeFiddle({
        fish: {
          bass: {
            hours: [6, 18],
            item: "bass",
            seasons: ["spring", "summer"],
            water_type: ["river"],
            weather: ["calm"],
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("bass" as ItemId)).toStrictEqual([
        {
          availability: {
            conditions: [
              { seasons: ["spring", "summer"], type: "season" },
              { type: "weather", weathers: ["calm"] },
              { end: 18, start: 6, type: "time" },
            ],
            type: "all",
          },
          type: "fish",
          waterTypes: ["river"],
        },
      ]);
    });

    it("adds no limits for false fields or every season & water type", () => {
      const acc = new SourceAccumulator("items");
      collectNaturalSources(
        makeFiddle({
          fish: {
            bass: {
              hours: false,
              seasons: ["spring", "summer", "fall", "winter"],
              water_type: ["river", "pond", "ocean"],
              weather: false,
            },
            carp: { seasons: false },
          },
        }),
        acc,
      );

      expect(acc.get("bass" as ItemId)).toStrictEqual([{ type: "fish" }]);
      expect(acc.get("carp" as ItemId)).toStrictEqual([{ type: "fish" }]);
    });

    it.each([
      ["seasons", [7]],
      ["seasons", []],
      ["seasons", 7],
      ["seasons", ["spring", "spring", "spring", "spring"]],
      ["seasons", ["autumn"]],
      ["weather", [7]],
      ["weather", ["fog"]],
      ["hours", [6]],
      ["hours", "6"],
      ["water_type", ["river", "river", "river"]],
      ["water_type", ["river", "pond", "lava"]],
      ["water_type", [7]],
      ["retrieval", [7]],
      ["retrieval", []],
    ])("throws for %s = %j instead of dropping the limit", (field, value) => {
      const fiddle = makeFiddle({ fish: { bass: { [field]: value } } });

      expect(() => {
        collectNaturalSources(fiddle, new SourceAccumulator("items"));
      }).toThrow(field);
    });

    it("uses the item field as target ID when present", () => {
      const fiddle = makeFiddle({
        fish: {
          bass_medium: {
            item: "bass",
            size: "medium",
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("bass" as ItemId)).toHaveLength(1);
    });

    it("adds a dive source for divespot retrieval", () => {
      const fiddle = makeFiddle({
        fish: {
          sea_urchin: {
            retrieval: ["divespot"],
            water_type: ["ocean"],
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("sea_urchin" as ItemId)).toStrictEqual([
        { type: "dive", waterTypes: ["ocean"] },
      ]);
    });

    it("adds a fish_trap source with bait item IDs for fish_trap retrieval", () => {
      const fiddle = makeFiddle({
        fish: {
          crab: {
            rarity: "common",
            retrieval: "fish_trap",
          },
        },
        items: {
          other: {
            apiaries_and_terrariums: {
              fish_bait_common: {
                attract: { max_rarity: "common", min_rarity: 10_000 },
                tags: ["fish_bait"],
              },
              fish_bait_uncommon: {
                attract: { max_rarity: "uncommon", min_rarity: "common" },
                tags: ["fish_bait"],
              },
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("crab" as ItemId)).toStrictEqual([
        { baitItemIds: ["fish_bait_common", "fish_bait_uncommon"], type: "fish_trap" },
      ]);
    });

    it("adds both fish and dive sources for fishing+divespot retrieval", () => {
      const fiddle = makeFiddle({
        fish: {
          salmon: {
            retrieval: ["fishing", "divespot"],
            seasons: ["spring"],
            water_type: ["river"],
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("salmon" as ItemId)).toStrictEqual([
        {
          availability: { seasons: ["spring"], type: "season" },
          type: "fish",
          waterTypes: ["river"],
        },
        { type: "dive", waterTypes: ["river"] },
      ]);
    });

    it("adds a bait_fish source for bait_only fish", () => {
      const fiddle = makeFiddle({
        fish: {
          massive_minnow: {
            bait_only: true,
            rarity: "very_very_common",
            retrieval: ["fishing", "mines"],
            seasons: ["spring", "summer", "fall", "winter"],
            water_type: ["pond", "river", "ocean"],
          },
        },
        items: {
          other: {
            apiaries_and_terrariums: {
              fish_bait_common: {
                attract: { max_rarity: "common", min_rarity: 10_000 },
                tags: ["fish_bait"],
              },
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("massive_minnow" as ItemId)).toStrictEqual([
        { baitItemIds: ["fish_bait_common"], type: "bait_fish" },
      ]);
    });

    it("adds a mine_fish source with biome ID for mines retrieval", () => {
      const fiddle = makeFiddle({
        dungeons: {
          dungeons: {
            biomes: [
              {
                name: "Deep Earth",
                votes: {
                  fish: [{ object: "cave_eel", votes: 30 }],
                },
              },
            ],
          },
        },
        fish: {
          cave_eel: {
            retrieval: "mines",
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("cave_eel" as ItemId)).toStrictEqual([
        { biomeId: "deep_earth", type: "mine_fish" },
      ]);
    });

    it("throws for bait_only fish without fishing+mines retrieval", () => {
      const fiddle = makeFiddle({
        fish: {
          bad_fish: {
            bait_only: true,
            rarity: "common",
            retrieval: ["fishing"],
          },
        },
        items: {
          other: {
            apiaries_and_terrariums: {
              fish_bait_common: {
                attract: { max_rarity: "common", min_rarity: 10_000 },
                tags: ["fish_bait"],
              },
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");

      expect(() => {
        collectNaturalSources(fiddle, acc);
      }).toThrow(/bait_only fish "bad_fish" has unexpected retrieval/u);
    });

    it("adds a mine_fish source without biome when fish is not in any dungeon biome", () => {
      const fiddle = makeFiddle({
        dungeons: { dungeons: { biomes: [] } },
        fish: {
          mystery_fish: {
            retrieval: "mines",
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("mystery_fish" as ItemId)).toStrictEqual([{ type: "mine_fish" }]);
    });

    it("throws for fish_trap with extra retrieval methods", () => {
      const fiddle = makeFiddle({
        fish: {
          odd_crab: {
            rarity: "common",
            retrieval: ["fish_trap", "divespot"],
          },
        },
        items: {
          other: {
            apiaries_and_terrariums: {
              fish_bait_common: {
                attract: { max_rarity: "common", min_rarity: 10_000 },
                tags: ["fish_bait"],
              },
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");

      expect(() => {
        collectNaturalSources(fiddle, acc);
      }).toThrow(/fish_trap fish "odd_crab" has unexpected extra retrieval/u);
    });

    it("throws for unknown retrieval methods", () => {
      const fiddle = makeFiddle({
        fish: {
          weird_fish: {
            retrieval: "teleportation",
          },
        },
      });

      const acc = new SourceAccumulator("items");

      expect(() => {
        collectNaturalSources(fiddle, acc);
      }).toThrow(/fish "weird_fish" has unknown retrieval methods: \[teleportation\]/u);
    });

    it("skips chest fish entries", () => {
      const fiddle = makeFiddle({
        fish: {
          treasure_chest: {
            is_chest: true,
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("treasure_chest" as ItemId)).toStrictEqual([]);
    });
  });

  describe("bugs", () => {
    it("adds a bug_catch source with location, season, weather, and time", () => {
      const fiddle = makeFiddle({
        bugs: {
          butterfly: {
            hours: [8, 16],
            locations: ["meadow", "forest"],
            seasons: ["spring"],
            weather: ["calm"],
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("butterfly" as ItemId)).toStrictEqual([
        {
          availability: {
            conditions: [
              { seasons: ["spring"], type: "season" },
              { type: "weather", weathers: ["calm"] },
              { end: 16, start: 8, type: "time" },
            ],
            type: "all",
          },
          locationIds: ["meadow", "forest"],
          type: "bug_catch",
        },
      ]);
    });
  });

  describe("forage", () => {
    it("adds a forage source for non-seasonal entries", () => {
      const fiddle = makeFiddle({
        forageables: {
          anywhere: ["mushroom"],
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("mushroom" as ItemId)).toStrictEqual([{ type: "forage" }]);
    });

    it("adds a seasonal forage source", () => {
      const fiddle = makeFiddle({
        forageables: {
          spring: {
            common: ["dandelion"],
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("dandelion" as ItemId)).toStrictEqual([
        { availability: { seasons: ["spring"], type: "season" }, type: "forage" },
      ]);
    });

    it("handles object entries with item field", () => {
      const fiddle = makeFiddle({
        forageables: {
          spring: {
            rare: [{ item: "truffle" }],
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("truffle" as ItemId)).toStrictEqual([
        { availability: { seasons: ["spring"], type: "season" }, type: "forage" },
      ]);
    });
  });

  describe("crops", () => {
    it("reads the prototype season, ignoring seed seasons, and adds a greenhouse route", () => {
      const fiddle = makeFiddle({
        items: {
          other: {
            crops_and_forage: {
              default: {},
              tomato: {
                crop_object: "tomato_plant",
                name: "Tomato",
                tags: ["crop"],
              },
              tomato_seeds: {
                crop_object: "tomato",
                name: "Tomato Seeds",
                seasons: ["winter"],
                tags: ["seed"],
              },
            },
          },
        },
        object_prototypes: { crop: { tomato: { seasons: "summer" } } },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("tomato" as ItemId)).toHaveLength(2);
      expect(acc.get("tomato" as ItemId)).toStrictEqual(
        expect.arrayContaining([
          {
            availability: { seasons: ["summer"], type: "season" },
            seedItemId: "tomato_seeds",
            type: "crop",
          },
          {
            availability: {
              questId: "upgrade_the_carpenters_shop",
              state: "completed",
              type: "quest",
            },
            greenhouse: true,
            seedItemId: "tomato_seeds",
            type: "crop",
          },
        ]),
      );
    });

    it.each([
      { expected: { seasons: ["spring", "fall"], type: "season" }, seasons: ["spring", "fall"] },
      { expected: undefined, seasons: ["spring", "summer", "fall", "winter"] },
    ])("handles prototype season arrays: $seasons", ({ expected, seasons }) => {
      const acc = new SourceAccumulator("items");
      collectNaturalSources(cropFixture({ seasons }), acc);
      const sources = acc.get("carrot" as ItemId);

      expect(sources).toHaveLength(2);
      expect(sources.find((source) => source.type === "crop" && !source.greenhouse)).toStrictEqual({
        seedItemId: "seed_carrot",
        type: "crop",
        ...(expected ? { availability: expected } : {}),
      });
    });

    it.each([undefined, null, "carrot"])(
      "rejects a missing or invalid crop prototype: %j",
      (prototype) => {
        expect(() => {
          collectNaturalSources(cropFixture(prototype), new SourceAccumulator("items"));
        }).toThrow(/seed_carrot.*carrot.*prototype/u);
      },
    );

    it.each([
      undefined,
      -1,
      0,
      false,
      null,
      [],
      "monsoon",
      ["spring", 3],
      ["spring", "spring", "spring", "spring"],
    ])("rejects missing, sentinel, or malformed prototype seasons: %j", (seasons) => {
      expect(() => {
        collectNaturalSources(cropFixture({ seasons }), new SourceAccumulator("items"));
      }).toThrow(/seed_carrot.*carrot.*seasons/u);
    });

    it("rejects a seed without a crop_object", () => {
      const fiddle = makeFiddle({
        items: { other: { crops_and_forage: { seed_carrot: { tags: ["seed"] } } } },
      });

      expect(() => {
        collectNaturalSources(fiddle, new SourceAccumulator("items"));
      }).toThrow(/seed_carrot.*crop_object/u);
    });

    it("does not treat seed-tagged native saplings as crops", () => {
      const fiddle = makeFiddle({
        items: {
          other: {
            crops_and_forage: {
              sapling_apple: { sapling: "tree_apple", tags: ["seed"] },
            },
          },
        },
      });
      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.entries()).toStrictEqual([]);
    });
  });

  describe("trees", () => {
    it("adds a tree source referencing the sapling", () => {
      const fiddle = makeFiddle({
        items: {
          other: {
            crops_and_forage: {
              apple_sapling: {
                name: "Apple Sapling",
                tags: ["sapling"],
                tree_product: "apple",
              },
              default: {},
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("apple" as ItemId)).toStrictEqual([
        { saplingItemId: "apple_sapling", type: "tree" },
      ]);
    });
  });

  describe("monsters", () => {
    it("adds a monster source with the monster ID", () => {
      const fiddle = makeFiddle({
        dungeons: {
          dungeons: {
            biomes: [{ votes: { enemy: [{ object: "blue_slime" }] } }],
          },
        },
        monsters: {
          slimes: {
            blue_slime: {
              drops: [{ item: "slime_goo" }],
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("slime_goo" as ItemId)).toStrictEqual([
        { monsterId: "blue_slime", type: "monster" },
      ]);
    });

    it.each([
      { dungeonData: {}, label: "missing" },
      { dungeonData: { biomes: {} }, label: "not an array" },
    ])("throws when the Mines biome table is $label", ({ dungeonData }) => {
      const fiddle = makeFiddle({
        dungeons: { dungeons: dungeonData },
        monsters: {
          slimes: {
            blue_slime: { drops: [{ item: "slime_goo" }] },
          },
        },
      });

      expect(() => {
        collectNaturalSources(fiddle, new SourceAccumulator("items"));
      }).toThrow("Expected dungeons.dungeons.biomes to be an array");
    });

    it("throws when Mines biome tables contain no monster IDs", () => {
      const fiddle = makeFiddle({
        dungeons: {
          dungeons: {
            biomes: [{ votes: { enemy: [] } }],
          },
        },
        monsters: {
          slimes: {
            blue_slime: { drops: [{ item: "slime_goo" }] },
          },
        },
      });

      expect(() => {
        collectNaturalSources(fiddle, new SourceAccumulator("items"));
      }).toThrow("No monster IDs found in dungeons.dungeons.biomes");
    });

    it("skips monsters absent from the Mines spawn tables", () => {
      const fiddle = makeFiddle({
        dungeons: {
          dungeons: {
            biomes: [
              { votes: { enemy: [{ object: "blue_slime" }] } },
              { votes: { mini_boss_enemy: [{ object: "mini_boss" }] } },
            ],
          },
        },
        monsters: {
          clods: {
            mini_boss: { drops: [{ item: "mini_boss_drop" }] },
            mistrilclod: { drops: [{ item: "ore_mistril" }] },
            rockclod_purple: { drops: [{ item: "perfect_pink_diamond" }] },
          },
          slimes: {
            blue_slime: { drops: [{ item: "slime_goo" }] },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("slime_goo" as ItemId)).toStrictEqual([
        { monsterId: "blue_slime", type: "monster" },
      ]);
      expect(acc.get("mini_boss_drop" as ItemId)).toStrictEqual([
        { monsterId: "mini_boss", type: "monster" },
      ]);
      expect(acc.get("ore_mistril" as ItemId)).toStrictEqual([]);
      expect(acc.get("perfect_pink_diamond" as ItemId)).toStrictEqual([]);
    });

    it("skips default and non-object monsters", () => {
      const fiddle = makeFiddle({
        dungeons: {
          dungeons: {
            biomes: [{ votes: { enemy: [{ object: "other_monster" }] } }],
          },
        },
        monsters: {
          slimes: {
            default: { drops: [{ item: "should_skip" }] },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("should_skip" as ItemId)).toStrictEqual([]);
    });
  });

  describe("animal products", () => {
    it("adds one Shiny Bead source without a species", () => {
      const fiddle = makeFiddle({
        items: { other: { ranching: { animal_currency: { tags: ["animal_product"] } } } },
      });
      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      expect(acc.get("animal_currency" as ItemId)).toStrictEqual([{ type: "animal_product" }]);
    });

    it("collects normal and golden products from each production table", () => {
      const fiddle = makeFiddle({
        items: {
          other: {
            ranching: {
              default: {},
              egg: {},
              feather: {},
              golden_egg: {},
              golden_feather: {},
            },
          },
        },
        ranching: {
          animals: {
            chicken: {
              production: {
                female: { golden_product: "golden_egg", normal_product: "egg" },
                male: { golden_product: "golden_feather", normal_product: "feather" },
              },
            },
            default: { production: { female: { normal_product: "<n/a>" } } },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      collectNaturalSources(fiddle, acc);

      for (const itemId of ["egg", "golden_egg", "feather", "golden_feather"]) {
        expect(acc.get(itemId as ItemId)).toStrictEqual([
          { animalId: "chicken", type: "animal_product" },
        ]);
      }
    });

    it("fails with the production field when a product references an unknown item", () => {
      const fiddle = makeFiddle({
        ranching: {
          animals: {
            cow: { production: { male: { golden_product: "unknown_horn" } } },
          },
        },
      });

      expect(() => {
        collectNaturalSources(fiddle, new SourceAccumulator("items"));
      }).toThrow(
        'ranching.animals.cow.production.male.golden_product references unknown item "unknown_horn"',
      );
    });
  });
});

describe(buildBaitRanges, () => {
  it("extracts bait ranges from items with fish_bait tag", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          apiaries_and_terrariums: {
            fish_bait_common: {
              attract: { max_rarity: "common", min_rarity: 10_000 },
              tags: ["fish_bait"],
            },
            fish_bait_rare: {
              attract: { max_rarity: "rare", min_rarity: "uncommon" },
              tags: ["fish_bait"],
            },
            honeycomb: {
              tags: ["crop"],
            },
          },
        },
      },
    });

    const ranges = buildBaitRanges(fiddle);

    expect(ranges).toStrictEqual([
      { itemId: "fish_bait_common", maxIdx: 4, minIdx: 0 },
      { itemId: "fish_bait_rare", maxIdx: 6, minIdx: 5 },
    ]);
  });

  it("skips items without attract data", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          apiaries_and_terrariums: {
            fish_bait_broken: {
              tags: ["fish_bait"],
            },
          },
        },
      },
    });

    expect(buildBaitRanges(fiddle)).toStrictEqual([]);
  });

  it("returns empty array when no bait items exist", () => {
    const fiddle = makeFiddle({});

    expect(buildBaitRanges(fiddle)).toStrictEqual([]);
  });
});

describe(buildFishBiomeMap, () => {
  it("maps fish objects to biome IDs", () => {
    const fiddle = makeFiddle({
      dungeons: {
        dungeons: {
          biomes: [
            {
              name: "Upper Mines",
              votes: {
                fish: [
                  { object: "rock_guppy", votes: 30 },
                  { object: "cave_eel", votes: 18 },
                ],
              },
            },
            {
              name: "The Lava Caves",
              votes: {
                fish: [{ object: "lava_piranha", votes: 30 }],
              },
            },
          ],
        },
      },
    });

    const map = buildFishBiomeMap(fiddle);

    expect(map.get("rock_guppy")).toBe("upper_mines");
    expect(map.get("cave_eel")).toBe("upper_mines");
    expect(map.get("lava_piranha")).toBe("lava_caves");
    expect(map.size).toBe(3);
  });

  it("strips 'The' prefix from biome names", () => {
    const fiddle = makeFiddle({
      dungeons: {
        dungeons: {
          biomes: [
            {
              name: "The Tide Caverns",
              votes: {
                fish: [{ object: "jellyfish", votes: 10 }],
              },
            },
          ],
        },
      },
    });

    const map = buildFishBiomeMap(fiddle);

    expect(map.get("jellyfish")).toBe("tide_caverns");
  });

  it("returns empty map when no dungeons data exists", () => {
    const fiddle = makeFiddle({});

    expect(buildFishBiomeMap(fiddle).size).toBe(0);
  });
});
