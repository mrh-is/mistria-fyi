import { expect, test } from "vitest";

import { deriveRecipeProductSources } from "./recipe-products.js";
import { SourceAccumulator } from "./source-accumulator.js";

import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";

test("links each recipe product to its recipe", () => {
  const recipeId = "essence_stone_giant" as RecipeId;
  const itemId = "essence_stone_giant" as ItemId;
  const accumulator = new SourceAccumulator("items");
  deriveRecipeProductSources(new Map([[recipeId, [itemId]]]), accumulator);

  expect(accumulator.get(itemId)).toEqual([{ type: "recipe", recipeId }]);
});
