import { describe, expect, it } from "vitest";

import type { Source } from "#lib/types/acquisition.js";
import type { CosmeticId, ItemId, MinesBiomeId, RecipeId } from "#lib/types/tracker-data.js";

import { SourceAccumulator } from "./source-accumulator.js";

const accumulateInBothOrders = (paths: Source[], target: RecipeId) => {
  const first = new SourceAccumulator("recipes");
  const reversed = new SourceAccumulator("recipes");
  for (const source of paths) {
    first.add(target, source);
  }
  for (const source of paths.toReversed()) {
    reversed.add(target, source);
  }
  return { first, reversed };
};

describe("source accumulators", () => {
  it("keeps item and cosmetic target namespaces independent", () => {
    const items = new SourceAccumulator("items");
    const cosmetics = new SourceAccumulator("cosmetics");

    items.add("shared_id" as ItemId, { type: "default" });
    cosmetics.add("shared_id" as CosmeticId, { level: 20, type: "renown" });

    expect(items.toRecord()).toStrictEqual({ shared_id: [{ type: "default" }] });
    expect(cosmetics.toRecord()).toStrictEqual({ shared_id: [{ level: 20, type: "renown" }] });
  });

  it("sorts target IDs and sources by canonical JSON", () => {
    const sources = new SourceAccumulator("items");

    sources.add("z_item" as ItemId, { type: "default" });
    sources.add("a_item" as ItemId, { storeId: "z_store" as never, type: "store" });
    sources.add("a_item" as ItemId, { level: 5, type: "renown" });

    expect(sources.toRecord()).toStrictEqual({
      a_item: [
        { level: 5, type: "renown" },
        { storeId: "z_store", type: "store" },
      ],
      z_item: [{ type: "default" }],
    });
  });

  it("preserves distinct gates for the same acquisition path", () => {
    const sources = new SourceAccumulator("items");
    const targetId = "item" as ItemId;
    const first: Source = {
      availability: { seasons: ["spring"], type: "season" },
      storeId: "general" as never,
      type: "store",
      visibility: { questId: "first" as never, type: "questCompleted" },
    };

    sources.add(targetId, first);
    sources.add(targetId, {
      ...first,
      visibility: { questId: "second" as never, type: "questCompleted" },
    });
    sources.add(targetId, {
      ...first,
      availability: { seasons: ["summer"], type: "season" },
    });

    const accumulated = sources.get(targetId);

    expect(accumulated).toHaveLength(3);
    expect(accumulated).toContain(first);
    expect(accumulated).toContainEqual({
      ...first,
      visibility: { questId: "second", type: "questCompleted" },
    });
  });

  it("uses the same gate-aware deduplication for recipes", () => {
    const sources = new SourceAccumulator("recipes");
    const recipeId = "stew" as RecipeId;
    const first: Source = {
      storeId: "general" as never,
      type: "store",
      visibility: { questId: "repair" as never, type: "questCompleted" },
    };
    sources.add(recipeId, first);
    sources.add(recipeId, { ...first });
    sources.add(recipeId, {
      ...first,
      visibility: { questId: "repair" as never, type: "questAvailable" },
    });

    expect(sources.get(recipeId)).toHaveLength(2);
  });

  it("reconciles conflicting gates as ordered, paired alternatives regardless of insertion order", () => {
    const target = "stew" as RecipeId;
    const paths: Source[] = [
      {
        availability: { seasons: ["spring"], type: "season" },
        storeId: "general" as never,
        type: "store",
        visibility: { questId: "repair" as never, type: "questCompleted" },
      },
      {
        availability: { seasons: ["summer"], type: "season" },
        storeId: "general" as never,
        type: "store",
        visibility: { questId: "repair" as never, type: "questAvailable" },
      },
      { storeId: "general" as never, type: "store" },
    ];
    const { first, reversed } = accumulateInBothOrders(paths, target);

    expect(first.get(target)).toStrictEqual(reversed.get(target));
    expect(first.get(target)).toHaveLength(3);
    expect(first.get(target)).toContainEqual(paths[0]);
    expect(first.get(target)).toContainEqual(paths[1]);
  });

  it("replaces sources for only the selected target", () => {
    const accumulator = new SourceAccumulator("items");
    accumulator.add("void_herb" as ItemId, {
      biomeId: "ancient_ruins" as MinesBiomeId,
      type: "mine",
    });
    accumulator.add("other_item" as ItemId, { type: "default" });

    accumulator.replace("void_herb" as ItemId, [
      { locationIds: ["mines" as never], type: "forage" },
    ]);

    expect(accumulator.get("void_herb" as ItemId)).toStrictEqual([
      { locationIds: ["mines"], type: "forage" },
    ]);
    expect(accumulator.get("other_item" as ItemId)).toStrictEqual([{ type: "default" }]);
  });
});
