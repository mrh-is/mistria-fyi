import type { Source } from "#lib/types/acquisition.js";
import type { RecipeId } from "#lib/types/tracker-data.js";
import { lookup } from "#lib/utils/record.js";

import { expectStringArray, optionalBoolean } from "../../data-shapes.js";
import { forEachItem } from "../../extractor-helpers.js";
import { toPerkId } from "../../ids.js";
import {
  EXCEPTIONS,
  PERK_BY_ITEM_ID,
  PERK_BY_SUBCATEGORY,
  isDragonForgedItem,
} from "../../overrides/game-facts.js";
import { sourceFileFor } from "../../parse/parse-fiddle.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import { canonicalSourceJson } from "../source-accumulator.js";

const isDefaultDragonForgedRecipe = (
  {
    itemId,
    item,
    category,
    subcategory,
  }: Readonly<{
    category: string;
    item: Readonly<Record<string, unknown>>;
    itemId: string;
    subcategory: string;
  }>,
  fiddle: ParsedGameData,
): boolean => {
  if (optionalBoolean(item, "recipe_is_default") !== true && isDragonForgedItem(itemId)) {
    const tags =
      item.tags === undefined
        ? []
        : expectStringArray(item.tags, {
            entityId: itemId,
            fieldPath: "tags",
            sourcePath: sourceFileFor(fiddle, `items.${category}.${subcategory}.${itemId}`),
          });
    return tags.includes("blacksmithing");
  }
  return false;
};

const addRecipeException = (
  itemId: string,
  recipeId: RecipeId,
  addReviewed: (recipeId: RecipeId, source: Source) => void,
): void => {
  const exception = lookup(EXCEPTIONS, itemId);
  if (exception) {
    addReviewed(recipeId, exception);
  }
};

/** Sources whose facts have no corresponding native item-acquisition table. */
export const collectRecipeOnlySources = (
  fiddle: ParsedGameData,
  recipes: RecipeAcquisitionContext,
): void => {
  const nativeSources = new Map(
    [...recipes.recipeIdByItemId.values()].map((id) => [
      id,
      recipes.sources.get(id).map((source) => canonicalSourceJson(source)),
    ]),
  );
  const addReviewed = (recipeId: RecipeId, source: Source): void => {
    if (nativeSources.get(recipeId)?.includes(canonicalSourceJson(source)) === true) {
      throw new Error(
        `Obsolete reviewed recipe source for ${recipeId}: native data now encodes ${canonicalSourceJson(source)}`,
      );
    }
    recipes.sources.add(recipeId, source);
  };
  forEachItem(fiddle, (itemId, item, { subCategory: subcategory, topCategory: category }) => {
    const recipeId = recipes.recipeIdByItemId.get(itemId);
    if (recipeId === undefined) {
      return;
    }

    const perkId = PERK_BY_ITEM_ID[itemId] ?? PERK_BY_SUBCATEGORY[subcategory];
    if (perkId) {
      addReviewed(recipeId, { perkId: toPerkId(perkId), type: "perk" });
    }

    if (isDefaultDragonForgedRecipe({ category, item, itemId, subcategory }, fiddle)) {
      addReviewed(recipeId, { type: "default" });
    }

    addRecipeException(itemId, recipeId, addReviewed);
  });
};
