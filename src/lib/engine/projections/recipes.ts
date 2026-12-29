import { trackerData } from "#lib/data/index.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { isSpoilered } from "#lib/engine/projections/category-projection.js";
import type {
  CategoryProjection,
  CategoryProjectionOptions,
  ChecklistRow,
} from "#lib/engine/projections/category-projection.js";
import { countShelfRows, shelfFacts } from "#lib/engine/shelves.js";
import type { AlmanacCategoryId, Item, ItemId, RecipeId } from "#lib/types/tracker-data.js";
import { recordEntries } from "#lib/utils/record.js";

interface RecipeRow extends ChecklistRow {
  readonly id: RecipeId;
}

interface RecipesProjection extends CategoryProjection {
  readonly rows: readonly RecipeRow[];
}

/** Every recipe is one step. Recipes gate on their own visibility. */
const projectRecipes = (
  ctx: ProgressContext,
  options: CategoryProjectionOptions = {},
): RecipesProjection => {
  const rows = recordEntries(trackerData.recipes).map(([id, recipe]): RecipeRow =>
    Object.assign(
      shelfFacts(recipe, ctx, {
        completed: ctx.progress.almanacRecipes.has(id),
        showsSource: options.showsSource,
      }),
      {
        id,
        spoilered: isSpoilered(recipe.visibility, options.progressionState),
      },
    ),
  );
  return { rows, totals: countShelfRows(rows) };
};

/** The recipe that makes `item`, if any. */
const recipeForItem = (item: Item): RecipeId | undefined =>
  item.sources.find((source) => source.type === "recipe")?.recipeId;

interface RecipePlacement {
  /** The canonical item of the first almanac entry in this category that the recipe makes. */
  readonly itemId: ItemId;
  readonly recipeId: RecipeId;
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the game's own IDs, for the two treats the almanac leaves out
const PET_TREAT_ITEMS = ["cat_treat", "dog_treat"] as ItemId[];

/**
 * Recipes made by almanac entries, grouped in almanac order. Ranching also lists the two pet
 * treats, which the Mill makes but the almanac leaves out. A shared recipe counts in each
 * section that shows it. The page total counts it once.
 */
const recipePlacements = (): {
  categoryId: AlmanacCategoryId;
  recipes: RecipePlacement[];
}[] =>
  recordEntries(trackerData.almanac).flatMap(([categoryId, category]) => {
    const seen = new Set<RecipeId>();
    const recipes: RecipePlacement[] = [];
    const itemIds = category.items.map((entry) => entry.itemIds[0]);
    if (categoryId === "ranching") {
      itemIds.push(...PET_TREAT_ITEMS.filter((id) => Object.hasOwn(trackerData.items, id)));
    }
    const addRecipe = (itemId: ItemId): void => {
      const recipeId = recipeForItem(trackerData.items[itemId]);
      if (recipeId === undefined || seen.has(recipeId)) {
        return;
      }
      seen.add(recipeId);
      recipes.push({ itemId, recipeId });
    };
    for (const itemId of itemIds) {
      addRecipe(itemId);
    }
    return recipes.length > 0 ? [{ categoryId, recipes }] : [];
  });

export { projectRecipes, recipeForItem, recipePlacements };
export type { RecipePlacement, RecipeRow, RecipesProjection };
