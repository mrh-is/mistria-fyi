import { describe, expect, it } from "vitest";

import { PipelineDiagnostics } from "../../diagnostics.js";
import { createRequirementContext } from "../../parse/requirements.js";
import { makeFiddle as makeFiddleBase } from "../../test-helpers.js";
import { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import { SourceAccumulator } from "../source-accumulator.js";
import { collectStoreSources as collectStoreSourcesImpl } from "./stores.js";

import type { CosmeticId, ItemId } from "#lib/types/tracker-data.js";

function collectStoreSources(
  fiddle: Parameters<typeof collectStoreSourcesImpl>[0],
  context: Parameters<typeof collectStoreSourcesImpl>[1],
  items: SourceAccumulator<"items">,
  cosmetics = new SourceAccumulator("cosmetics"),
): void {
  collectStoreSourcesImpl(
    fiddle,
    context,
    items,
    cosmetics,
    new AnimalCosmeticSourceAccumulator(),
    {
      diagnostics: new PipelineDiagnostics(),
      knownRecipeIds: new Set(),
      recipeIdByItemId: new Map(),
      sources: new SourceAccumulator("recipes"),
    },
  );
}

function makeFiddle(overrides: Record<string, unknown> = {}) {
  return makeFiddleBase({ requirements: {}, stores: {}, ...overrides });
}

const defaultContext = createRequirementContext({});

describe("collectStoreSources", () => {
  it("adds a store source for constant stock string entries", () => {
    const fiddle = makeFiddle({
      stores: {
        general: {
          categories: [{ constant_stock: ["wood"] }],
        },
      },
    });

    const acc = new SourceAccumulator("items");
    collectStoreSources(fiddle, defaultContext, acc);

    expect(acc.get("wood" as ItemId)).toEqual([{ type: "store", storeId: "general" }]);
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
    collectStoreSources(fiddle, defaultContext, acc);

    expect(acc.get("seed_turnip" as ItemId)).toEqual([
      {
        type: "store",
        availability: { type: "season", seasons: ["spring"] },
        storeId: "general",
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
    collectStoreSources(fiddle, defaultContext, acc);

    const sources = acc.get("seed_carrot" as ItemId);

    expect(sources).toEqual([
      {
        type: "store",
        availability: {
          type: "all",
          conditions: expect.arrayContaining([{ type: "season", seasons: ["spring"] }]) as unknown,
        },
        storeId: "general",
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
    collectStoreSources(fiddle, defaultContext, acc);

    const sources = acc.get("perk_item" as ItemId);

    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      type: "store",
      storeId: "general",
    });
    expect(sources[0]).not.toHaveProperty("perkId");
  });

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
    collectStoreSources(fiddle, defaultContext, acc);

    expect(acc.get("real_item" as ItemId)).toHaveLength(1);
  });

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
    collectStoreSources(fiddle, defaultContext, acc, cosmetics);

    expect(cosmetics.get("fancy_hat" as CosmeticId)).toEqual([
      { type: "store", storeId: "clothing" },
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
    collectStoreSources(fiddle, defaultContext, acc);

    expect(acc.get("skip_me" as ItemId)).toEqual([]);
    expect(acc.get("keep_me" as ItemId)).toHaveLength(1);
  });
});
