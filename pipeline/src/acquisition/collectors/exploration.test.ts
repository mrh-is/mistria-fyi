import { describe, expect, it } from "vitest";

import type { CosmeticId, ItemId } from "#lib/types/tracker-data.js";

import { PipelineDiagnostics } from "../../diagnostics.js";
import { makeFiddle as makeFiddleBase } from "../../test-helpers.js";
import { SourceAccumulator } from "../source-accumulator.js";
import { collectExplorationSources as collectExplorationSourcesImpl } from "./exploration.js";

const collectExplorationSources = (
  fiddle: Parameters<typeof collectExplorationSourcesImpl>[0],
  items: SourceAccumulator<"items">,
  cosmetics: SourceAccumulator<"cosmetics">,
): void => {
  collectExplorationSourcesImpl(fiddle, {
    accumulator: items,
    cosmeticAccumulator: cosmetics,
    recipes: {
      diagnostics: new PipelineDiagnostics(),
      knownRecipeIds: new Set(),
      recipeIdByItemId: new Map(),
      sources: new SourceAccumulator("recipes"),
    },
  });
};

const makeFiddle = (overrides: Record<string, unknown> = {}) =>
  makeFiddleBase({
    artifacts: {},
    dungeons: {},
    fishing: {},
    museum_wings: {},
    ...overrides,
  });

describe("collectExplorationSources: mine biomes", () => {
  describe("mine biome sources", () => {
    it("adds mine sources for biome armor items", () => {
      const fiddle = makeFiddle({
        dungeons: {
          biomes: [
            {
              armor: ["scrap_metal_helmet", "scrap_metal_chestpiece"],
              name: "Upper Mines",
            },
          ],
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("scrap_metal_helmet" as ItemId)).toStrictEqual([
        { biomeId: "upper_mines", type: "mine" },
      ]);
      expect(acc.get("scrap_metal_chestpiece" as ItemId)).toStrictEqual([
        { biomeId: "upper_mines", type: "mine" },
      ]);
    });

    it("adds mine sources for biome cosmetics", () => {
      const fiddle = makeFiddle({
        dungeons: {
          biomes: [
            {
              cosmetics: ["head_miners_helmet"],
              name: "Upper Mines",
            },
          ],
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(cosAcc.get("head_miners_helmet" as CosmeticId)).toStrictEqual([
        { biomeId: "upper_mines", type: "mine" },
      ]);
    });

    it("adds mine sources for biome furniture", () => {
      const fiddle = makeFiddle({
        dungeons: {
          biomes: [
            {
              furniture: ["miners_copper_node"],
              name: "Upper Mines",
            },
          ],
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("miners_copper_node" as ItemId)).toStrictEqual([
        { biomeId: "upper_mines", type: "mine" },
      ]);
    });

    it("adds mine sources for dungeon delicacies", () => {
      const fiddle = makeFiddle({
        dungeons: {
          biomes: [
            {
              dungeon_delicacies: ["baked_sweetroot"],
              name: "Upper Mines",
            },
          ],
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("baked_sweetroot" as ItemId)).toStrictEqual([
        { biomeId: "upper_mines", type: "mine" },
      ]);
    });

    it("uses descriptive biome IDs derived from names", () => {
      const fiddle = makeFiddle({
        dungeons: {
          biomes: [
            { armor: ["item_a"], name: "Upper Mines" },
            { armor: ["item_b"], name: "The Tide Caverns" },
          ],
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("item_a" as ItemId)).toStrictEqual([{ biomeId: "upper_mines", type: "mine" }]);
      expect(acc.get("item_b" as ItemId)).toStrictEqual([
        { biomeId: "tide_caverns", type: "mine" },
      ]);
    });
  });
});

describe("collectExplorationSources: fishing chests", () => {
  describe("fishing chest sources", () => {
    it("adds treasure_chest sources for item entries", () => {
      const fiddle = makeFiddle({
        fishing: {
          chest_tables: {
            wood: {
              items: [{ kind: "item", value: "canned_sardines" }],
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("canned_sardines" as ItemId)).toStrictEqual([
        { tier: "wood", type: "treasure_chest" },
      ]);
    });

    it("adds treasure_chest sources for cosmetic entries to cosmetic accumulator", () => {
      const fiddle = makeFiddle({
        fishing: {
          chest_tables: {
            abyss: {
              items: [
                { cosmetic: "back_gear_ancient_witch_broom", kind: "cosmetic", value: "cosmetic" },
              ],
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(cosAcc.get("back_gear_ancient_witch_broom" as CosmeticId)).toStrictEqual([
        { tier: "abyss", type: "treasure_chest" },
      ]);
    });

    it("skips recipe entries in fishing chests", () => {
      const fiddle = makeFiddle({
        fishing: {
          chest_tables: {
            wood: {
              items: [
                { kind: "item", value: "canned_sardines" },
                { kind: "recipe", value: "canned_sardines" },
              ],
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("canned_sardines" as ItemId)).toStrictEqual([
        { tier: "wood", type: "treasure_chest" },
      ]);
    });

    it("handles multiple tiers", () => {
      const fiddle = makeFiddle({
        fishing: {
          chest_tables: {
            copper: { items: [{ kind: "item", value: "ore_sapphire" }] },
            wood: { items: [{ kind: "item", value: "seaweed" }] },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("seaweed" as ItemId)).toStrictEqual([
        { tier: "wood", type: "treasure_chest" },
      ]);
      expect(acc.get("ore_sapphire" as ItemId)).toStrictEqual([
        { tier: "copper", type: "treasure_chest" },
      ]);
    });
  });
});

describe("collectExplorationSources: wishing wells & artifact digs", () => {
  describe("wishing well sources", () => {
    it("uses the configured low and high prices for small and large rolls", () => {
      const fiddle = makeFiddle({
        misc: {
          wishing_well: {
            high_price: 500,
            low_price: 100,
          },
        },
        wishing_well: {
          common: {
            large_roll: [{ item: "dragon_road_wall" }, { cosmetic: "head_teapot" }],
            small_roll: [{ item: "small_prize" }, { cosmetic: "head_soup_pot" }],
          },
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("small_prize" as ItemId)).toStrictEqual([{ cost: 100, type: "wishing_well" }]);
      expect(acc.get("dragon_road_wall" as ItemId)).toStrictEqual([
        { cost: 500, type: "wishing_well" },
      ]);
      expect(cosAcc.get("head_teapot" as CosmeticId)).toStrictEqual([
        { cost: 500, type: "wishing_well" },
      ]);
      expect(cosAcc.get("head_soup_pot" as CosmeticId)).toStrictEqual([
        { cost: 100, type: "wishing_well" },
      ]);
    });
  });

  describe("artifact dig sources", () => {
    it("adds artifact_dig sources for all loot entries", () => {
      const fiddle = makeFiddle({
        artifacts: {
          loot: {
            peat: "common",
            sod: "common",
          },
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("peat" as ItemId)).toStrictEqual([{ type: "artifact_dig" }]);
      expect(acc.get("sod" as ItemId)).toStrictEqual([{ type: "artifact_dig" }]);
    });

    it("includes location IDs when artifact belongs to a location set", () => {
      const fiddle = makeFiddle({
        artifacts: {
          locations: {
            narrows: "aldarian",
          },
          loot: {
            aldarian_sword: "uncommon",
            peat: "common",
          },
        },
        museum_wings: {
          archaeology: {
            sets: {
              aldarian: {
                items: ["aldarian_sword", "family_crest_pendant"],
              },
            },
          },
        },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.get("aldarian_sword" as ItemId)).toStrictEqual([
        { locationIds: ["narrows"], type: "artifact_dig" },
      ]);
      expect(acc.get("peat" as ItemId)).toStrictEqual([{ type: "artifact_dig" }]);
    });

    it("handles empty loot table", () => {
      const fiddle = makeFiddle({
        artifacts: { loot: {} },
      });

      const acc = new SourceAccumulator("items");
      const cosAcc = new SourceAccumulator("cosmetics");
      collectExplorationSources(fiddle, acc, cosAcc);

      expect(acc.entries()).toHaveLength(0);
    });
  });
});
