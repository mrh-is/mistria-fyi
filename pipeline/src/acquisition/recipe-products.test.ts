import { expect, test } from "vitest";

import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";

import { deriveRecipeProductSources } from "./recipe-products.js";
import { SourceAccumulator } from "./source-accumulator.js";

test("links each recipe product to its recipe", () => {
  const recipeId = "essence_stone_giant" as RecipeId;
  const itemId = "essence_stone_giant" as ItemId;
  const accumulator = new SourceAccumulator("items");
  deriveRecipeProductSources(new Map([[recipeId, [itemId]]]), accumulator);

  expect(accumulator.get(itemId)).toStrictEqual([{ recipeId, type: "recipe" }]);
});
