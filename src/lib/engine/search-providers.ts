import { getAlmanacEntryVariant } from "#lib/data/item-variants.js";
import { getAlmanacEntryNames, getName } from "#lib/data/names.js";
import type { LocalizedCategoryId } from "#lib/data/names.js";
import { projectAlmanac } from "#lib/engine/projections/almanac.js";
import { projectCosmetics } from "#lib/engine/projections/cosmetics.js";
import { projectMuseum } from "#lib/engine/projections/museum.js";
import { projectQuests } from "#lib/engine/projections/quests.js";
import { projectRecipes, recipePlacements } from "#lib/engine/projections/recipes.js";
import { projectVillagers } from "#lib/engine/projections/villagers.js";
import type { SearchCandidate, SearchContext } from "#lib/engine/search.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";

/*
 * Each searchable category turns its own projection into candidates. Search's context projects
 * every category with default availability windows & the player's progression, so `available` &
 * `spoilered` mean the same thing in every provider; providers only decide which rows to offer,
 * how to name them, & which item their category page pictures (`sprite`).
 */

/** One result per collapsed row, by canonical ID; a row in several sections appears once. */
const searchAlmanac = function* searchAlmanac({
  locale,
  progressionState,
  projectionContext,
}: SearchContext): Iterable<SearchCandidate> {
  const searchableRows = projectAlmanac(projectionContext, { progressionState }).rows.filter(
    (row) => row.obtainable && !row.spoilered,
  );
  for (const row of searchableRows) {
    const [name, ...otherLocalizedNames] = getAlmanacEntryNames(row.entry, locale);
    const [englishName, ...otherEnglishNames] = getAlmanacEntryNames(row.entry, "en");
    const variant = getAlmanacEntryVariant(row.entry, locale);
    const englishVariant = getAlmanacEntryVariant(row.entry, "en");
    yield {
      englishName,
      localizedName: name,
      otherEnglishNames,
      otherLocalizedNames,
      result: () => ({
        available: row.completed || row.doable,
        category: "almanac",
        completed: row.completed,
        id: row.canonicalId,
        name,
        sprite: row.canonicalId,
        ...(hasText(variant) ? { subtitle: variant } : {}),
      }),
      ...(hasText(variant) && hasText(englishVariant)
        ? { terms: { english: [englishVariant], localized: [variant] } }
        : {}),
    };
  }
};

const searchCosmetics = function* searchCosmetics({
  locale,
  progressionState,
  projectionContext,
}: SearchContext): Iterable<SearchCandidate> {
  const searchableRows = projectCosmetics(projectionContext, { progressionState }).rows.filter(
    (row) => !row.spoilered,
  );
  for (const row of searchableRows) {
    yield simple({ category: "cosmetics", completed: row.completed, id: row.id }, locale);
  }
};

/**
 * Museum results use raw item IDs, not almanac entries. An item in both the Almanac and the Museum
 * yields two results: the completion sets and toggle actions are independent.
 */
const searchMuseum = function* searchMuseum({
  locale,
  progressionState,
  projectionContext,
}: SearchContext): Iterable<SearchCandidate> {
  const searchableRows = projectMuseum(projectionContext, { progressionState }).rows.filter(
    (row) => row.obtainable && !row.spoilered,
  );
  for (const row of searchableRows) {
    const name = getName("items", row.id, locale);
    yield {
      englishName: getName("items", row.id, "en"),
      localizedName: name,
      result: () => ({
        available: row.completed || row.doable,
        category: "museum",
        completed: row.completed,
        id: row.id,
        name,
        sprite: row.id,
      }),
    };
  }
};

/** Pregnancy quests are surfaced through their villager, so only the projection's rows appear. */
const searchQuests = function* searchQuests({
  locale,
  progressionState,
  projectionContext,
}: SearchContext): Iterable<SearchCandidate> {
  const searchableRows = projectQuests(projectionContext, { progressionState }).rows.filter(
    (row) => !row.spoilered,
  );
  for (const row of searchableRows) {
    yield simple({ category: "quests", completed: row.completed, id: row.id }, locale);
  }
};

/**
 * Recipes are gated by recipe visibility, not item visibility. Each is pictured with the item its
 * Recipes page row shows.
 */
const searchRecipes = function* searchRecipes({
  locale,
  progressionState,
  projectionContext,
}: SearchContext): Iterable<SearchCandidate> {
  const searchableRows = projectRecipes(projectionContext, { progressionState }).rows.filter(
    (row) => !row.spoilered,
  );
  for (const row of searchableRows) {
    yield simple(
      { category: "recipes", completed: row.completed, id: row.id, sprite: recipeSprite(row.id) },
      locale,
    );
  }
};

const searchVillagers = function* searchVillagers({
  locale,
  progressionState,
  projectionContext,
}: SearchContext): Iterable<SearchCandidate> {
  const searchableRows = projectVillagers(projectionContext, { progressionState }).rows.filter(
    (row) => !row.spoilered,
  );
  for (const row of searchableRows) {
    yield simple({ category: "villagers", completed: row.completed, id: row.id }, locale);
  }
};

let recipeSprites: ReadonlyMap<RecipeId, ItemId> | undefined;

/**
 * The item the Recipes page pictures for `id`, from its first placement there. A recipe that page
 * doesn't list has no picture.
 */
const recipeSprite = (id: RecipeId): ItemId | undefined => {
  recipeSprites ??= buildRecipeSprites();
  return recipeSprites.get(id);
};

const buildRecipeSprites = (): ReadonlyMap<RecipeId, ItemId> => {
  const sprites = new Map<RecipeId, ItemId>();
  for (const { recipes } of recipePlacements()) {
    for (const { itemId, recipeId } of recipes) {
      if (!sprites.has(recipeId)) {
        sprites.set(recipeId, itemId);
      }
    }
  }
  return sprites;
};

/** A row whose category shares its name chunk & needs no detail. */
const simple = <Category extends "cosmetics" | "quests" | "recipes" | "villagers">(
  {
    category,
    completed,
    id,
    sprite,
  }: Readonly<{
    category: Category;
    completed: boolean;
    id: LocalizedCategoryId[Category];
    sprite?: ItemId;
  }>,
  locale: LocaleCode,
): SearchCandidate => {
  const name = getName(category, id, locale);
  return {
    englishName: getName(category, id, "en"),
    localizedName: name,
    result: () => ({ available: true, category, completed, id, name, sprite }),
  };
};

export {
  searchAlmanac,
  searchCosmetics,
  searchMuseum,
  searchQuests,
  searchRecipes,
  searchVillagers,
};
