import type { Stateful } from "#lib/utils/mutable.js";

import { optionalBoolean, optionalString } from "../data-shapes.js";
import type { PipelineDiagnostics } from "../diagnostics.js";
import { appendToMultimap, forEachItem } from "../extractor-helpers.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { craftingMenuProducts } from "./recipe-menus.js";

interface RawRecipeEntry {
  readonly isDefault: boolean;
  readonly itemId: string;
  readonly name: string;
  readonly recipeId: string;
}

const craftingMenuRecipeIds = (fiddle: ParsedGameData, entries: readonly RawRecipeEntry[]) => {
  const menuProducts = craftingMenuProducts(fiddle);
  return (
    menuProducts &&
    new Set(
      entries.filter(({ itemId }) => menuProducts.has(itemId)).map(({ recipeId }) => recipeId),
    )
  );
};

const groupRecipes = (fiddle: ParsedGameData, diagnostics: Stateful<PipelineDiagnostics>) => {
  const entries = collectRecipeEntries(fiddle);
  const menuRecipeIds = craftingMenuRecipeIds(fiddle, entries);
  const itemIdToRecipeId = new Map<string, string>();
  const grouped = new Map<string, RawRecipeEntry[]>();
  const menuEntries = entries.filter(
    (entry) => !menuRecipeIds || menuRecipeIds.has(entry.recipeId),
  );
  for (const entry of menuEntries) {
    itemIdToRecipeId.set(entry.itemId, entry.recipeId);
    appendToMultimap(grouped, entry.recipeId, entry);
  }
  validateRecipeIdCollisions(itemIdToRecipeId, grouped, diagnostics);
  return { grouped, itemIdToRecipeId };
};

const readRecipeFlag = (
  itemId: string,
  item: Readonly<Record<string, unknown>>,
): boolean | undefined => {
  const hasRecipe = Array.isArray(item.recipe) || typeof item.recipe_key === "string";
  const isDefault = optionalBoolean(item, "recipe_is_default") === true;

  if (!hasRecipe && isDefault) {
    console.log(
      `  Diagnostic: "${itemId}" has recipe_is_default but no recipe array or recipe_key — skipped`,
    );
    return;
  }

  if (!hasRecipe) {
    return;
  }
  return isDefault;
};

const collectRecipeEntries = (fiddle: ParsedGameData): RawRecipeEntry[] => {
  const entries: RawRecipeEntry[] = [];

  forEachItem(fiddle, (itemId, item, { subCategory: subCatKey }) => {
    if (subCatKey === "unreviewed_new_items") {
      return;
    }

    const isDefault = readRecipeFlag(itemId, item);
    if (isDefault === undefined) {
      return;
    }

    const recipeKey = optionalString(item, "recipe_key");
    const recipeId = recipeKey ?? itemId;
    const name = optionalString(item, "name") ?? itemId;

    entries.push({ isDefault, itemId, name, recipeId });
  });

  return entries;
};

const validateRecipeIdCollisions = (
  itemIdToRecipeId: ReadonlyMap<string, string>,
  grouped: ReadonlyMap<string, readonly RawRecipeEntry[]>,
  diagnostics: Stateful<PipelineDiagnostics>,
): void => {
  const renamedRecipes = [...itemIdToRecipeId].filter(([itemId, recipeId]) => itemId !== recipeId);
  for (const [itemId, recipeId] of renamedRecipes) {
    if (grouped.has(itemId) && itemId !== recipeId) {
      diagnostics.add({
        fieldPath: `recipes.${itemId}`,
        kind: "recipe-id-collision",
        message: `item ID "${itemId}" is also a recipe key for a different group`,
        targetId: itemId,
      });
    }
  }
};

export { groupRecipes };
export type { RawRecipeEntry };
