import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";

import type { SourceAccumulator } from "./source-accumulator.js";

export const deriveRecipeProductSources = (
  recipeMemberItems: ReadonlyMap<RecipeId, readonly ItemId[]>,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  for (const [recipeId, itemIds] of recipeMemberItems) {
    for (const itemId of itemIds) {
      accumulator.add(itemId, { recipeId, type: "recipe" });
    }
  }
};
