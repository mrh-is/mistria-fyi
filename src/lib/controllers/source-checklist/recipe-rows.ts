import { trackerData } from "#lib/data/index.js";
import { getName } from "#lib/data/names.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { recipePlacements } from "#lib/engine/projections/recipes.js";
import { userState } from "#lib/stores/user-state.svelte.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

import type { SourceChecklistRow } from "./checklist-row.js";
import { checklistRow } from "./checklist-row.js";

/** The item each recipe makes, by its first placement. */
const recipeItems = (): Map<RecipeId, ItemId> =>
  new Map(
    [...recipePlacements()]
      .flatMap(({ recipes }) => recipes)
      .toReversed()
      .map(({ itemId, recipeId }) => [recipeId, itemId]),
  );

const recipeRows = (ctx: ProgressContext, locale: LocaleCode): SourceChecklistRow[] => {
  const itemIds = recipeItems();
  return recordEntries(trackerData.recipes).map(([id, recipe]) => {
    const itemId = itemIds.get(id);
    return checklistRow({
      category: "recipes",
      completed: ctx.progress.almanacRecipes.has(id),
      entity: recipe,
      id,
      name:
        itemId === undefined ? getName("recipes", id, locale) : getName("items", itemId, locale),
      reportCategory: "recipe",
      toggle: () => {
        userState.toggleAlmanacRecipe(id);
      },
    });
  });
};

export { recipeRows };
