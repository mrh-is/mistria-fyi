import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";

import type { SourceAccumulator } from "./source-accumulator.js";

export const deriveRecipeProductSources = (
  recipeMemberItems: Map<RecipeId, ItemId[]>,
  accumulator: SourceAccumulator<"items">,
): void => {
  for (const [recipeId, itemIds] of recipeMemberItems) {
    for (const itemId of itemIds) {
      accumulator.add(itemId, { recipeId, type: "recipe" });
    }
  }
};
