import { describe, expect, it } from "vitest";

import type { CosmeticId, ItemId } from "#lib/types/tracker-data.js";

import { PipelineDiagnostics } from "../../diagnostics.js";
import { createRequirementContext } from "../../parse/requirements.js";
import { makeFiddle as makeFiddleBase } from "../../test-helpers.js";
import { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import { SourceAccumulator } from "../source-accumulator.js";
import { collectStoreSources as collectStoreSourcesImpl } from "./stores.js";

interface StoreSources {
  cosmetics?: SourceAccumulator<"cosmetics">;
  items: SourceAccumulator<"items">;
}

const collectStoreSources = (
  fiddle: Parameters<typeof collectStoreSourcesImpl>[0],
  context: Parameters<typeof collectStoreSourcesImpl>[1],
  { items, cosmetics = new SourceAccumulator("cosmetics") }: StoreSources,
): void => {
  collectStoreSourcesImpl(fiddle, context, {
    accumulator: items,
    animalCosmeticAccumulator: new AnimalCosmeticSourceAccumulator(),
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
  makeFiddleBase({ requirements: {}, stores: {}, ...overrides });

const defaultContext = createRequirementContext({});

describe("collectStoreSources: stock availability", () => {
  it("adds a store source for constant stock string entries", () => {
    const fiddle = makeFiddle({
      stores: {
        general: {
          categories: [{ constant_stock: ["wood"] }],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectStoreSources(fiddle, defaultContext, { items: acc });

    expect(acc.get("wood" as ItemId)).toStrictEqual([{ storeId: "general", type: "store" }]);
  });

  it("adds seasonal availability for seasonal stock", () => {
    const fiddle = makeFiddle({
      stores: {
        general: {
          categories: [
            {
              seasonal: {
                spring: ["seed_turnip"],
              },
            },
          ],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectStoreSources(fiddle, defaultContext, { items: acc });

    expect(acc.get("seed_turnip" as ItemId)).toStrictEqual([
      {
        availability: { seasons: ["spring"], type: "season" },
        storeId: "general",
        type: "store",
      },
    ]);
  });

  it("projects upgrade requirements as availability conditions on store sources", () => {
    const fiddle = makeFiddle({
      stores: {
        general: {
          categories: [
            {
              seasonal: {
                spring: [{ item: "seed_carrot", requirements: { repaired_general_store: true } }],
              },
            },
          ],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectStoreSources(fiddle, defaultContext, { items: acc });

    const sources = acc.get("seed_carrot" as ItemId);

    expect(sources).toStrictEqual([
      {
        availability: {
          conditions: expect.arrayContaining([{ seasons: ["spring"], type: "season" }]) as unknown,
          type: "all",
        },
        storeId: "general",
        type: "store",
      },
    ]);
  });

  it("projects perk requirements as perk-gated store sources", () => {
    const fiddle = makeFiddle({
      stores: {
        general: {
          categories: [
            {
              constant_stock: [{ item: "perk_item", requirements: { has_perk: "taste_maker" } }],
            },
          ],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectStoreSources(fiddle, defaultContext, { items: acc });

    const sources = acc.get("perk_item" as ItemId);

    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      storeId: "general",
      type: "store",
    });
    expect(sources[0]).not.toHaveProperty("perkId");
  });
});

describe("collectStoreSources: stock entries", () => {
  it("skips recipe and crafting scrolls", () => {
    const fiddle = makeFiddle({
      stores: {
        general: {
          categories: [
            {
              constant_stock: [
                { item: "real_item" },
                { recipe_scroll: "some_recipe" },
                { crafting_scroll: "some_craft" },
              ],
            },
          ],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectStoreSources(fiddle, defaultContext, { items: acc });

    expect(acc.get("real_item" as ItemId)).toHaveLength(1);
  });

  it("rejects an empty item ID beside a scroll", () => {
    const fiddle = makeFiddle({
      stores: {
        general: { categories: [{ constant_stock: [{ item: "", recipe_scroll: "some_recipe" }] }] },
      },
    });

    expect(() => {
      collectStoreSources(fiddle, defaultContext, { items: new SourceAccumulator("items") });
    }).toThrow("Expected item ID");
  });

  it.each([{ recipe_scroll: "" }, { recipe_scroll: 5 }, { crafting_scroll: "" }])(
    "rejects a malformed scroll: %j",
    (entry) => {
      const fiddle = makeFiddle({
        stores: { general: { categories: [{ constant_stock: [entry] }] } },
      });

      expect(() => {
        collectStoreSources(fiddle, defaultContext, { items: new SourceAccumulator("items") });
      }).toThrow("Expected nonempty string for");
    },
  );

  it("handles cosmetic stock entries", () => {
    const fiddle = makeFiddle({
      stores: {
        clothing: {
          categories: [{ constant_stock: [{ cosmetic: "fancy_hat" }] }],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    const cosmetics = new SourceAccumulator("cosmetics");
    collectStoreSources(fiddle, defaultContext, { cosmetics, items: acc });

    expect(cosmetics.get("fancy_hat" as CosmeticId)).toStrictEqual([
      { storeId: "clothing", type: "store" },
    ]);
  });

  it("skips default store entries", () => {
    const fiddle = makeFiddle({
      stores: {
        default: {
          categories: [{ constant_stock: ["skip_me"] }],
        },
        general: {
          categories: [{ constant_stock: ["keep_me"] }],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectStoreSources(fiddle, defaultContext, { items: acc });

    expect(acc.get("skip_me" as ItemId)).toStrictEqual([]);
    expect(acc.get("keep_me" as ItemId)).toHaveLength(1);
  });
});
