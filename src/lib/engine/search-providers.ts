import { getAlmanacEntryVariant } from "#lib/data/item-variants.js";
import { animalNameId, getAlmanacEntryNames, getName } from "#lib/data/names.js";
import type { LocalizedCategoryId } from "#lib/data/names.js";
import { projectAlmanac } from "#lib/engine/projections/almanac.js";
import { projectAnimals } from "#lib/engine/projections/animals.js";
import type { AnimalsRow } from "#lib/engine/projections/animals.js";
import { projectCosmetics } from "#lib/engine/projections/cosmetics.js";
import { projectMuseum } from "#lib/engine/projections/museum.js";
import { projectQuests } from "#lib/engine/projections/quests.js";
import { projectRecipes, recipePlacements } from "#lib/engine/projections/recipes.js";
import { projectVillagers } from "#lib/engine/projections/villagers.js";
import type { SearchCandidate, SearchContext } from "#lib/engine/search.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { ItemId, RecipeId } from "#lib/types/tracker-data.js";
import { composeDescriptorName } from "#lib/utils/format.js";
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

/** Animal variants, animal cosmetics (matched on the composed name), mounts, & pet collectibles. */
const searchAnimals = function* searchAnimals({
  locale,
  progressionState,
  projectionContext,
}: SearchContext): Iterable<SearchCandidate> {
  const searchableRows = projectAnimals(projectionContext, { progressionState }).rows.filter(
    (row) => !row.spoilered,
  );
  for (const row of searchableRows) {
    yield animalCandidate(row.kind, row, locale);
  }
};

type AnimalRowByKind = { [Kind in AnimalsRow["kind"]]: Extract<AnimalsRow, { kind: Kind }> };

const animalCandidate = <Kind extends keyof AnimalRowByKind>(
  kind: Kind,
  row: AnimalRowByKind[Kind],
  locale: LocaleCode,
): SearchCandidate => animalCandidates[kind](row, locale);

const animalCandidates: {
  [Kind in keyof AnimalRowByKind]: (
    row: AnimalRowByKind[Kind],
    locale: LocaleCode,
  ) => SearchCandidate;
} = {
  cosmetic: (row, locale) => {
    const nameId = animalNameId(row.animalId, "cosmetics", row.cosmeticId);
    const coreId = animalNameId(row.animalId, "core");
    const name = getName("animals", nameId, locale);
    const fullName = composeDescriptorName(getName("animals", coreId, locale), name, locale);
    return {
      englishName: composeDescriptorName(
        getName("animals", coreId, "en"),
        getName("animals", nameId, "en"),
        "en",
      ),
      localizedName: fullName,
      result: () => ({
        available: true,
        category: "animals",
        completed: row.completed,
        fullName,
        id: `${row.animalId}:${row.cosmeticId}`,
        name,
      }),
    };
  },
  mountAppearance: (row, locale) =>
    collectible(
      {
        chunk: "mount",
        completed: row.completed,
        id: `mount-appearance:${row.id}`,
        nameId: row.id,
      },
      locale,
    ),
  mountPerk: (row, locale) =>
    collectible(
      { chunk: "perks", completed: row.completed, id: `mount-perk:${row.id}`, nameId: row.id },
      locale,
    ),
  petCosmetic: (row, locale) =>
    collectible(
      {
        chunk: "pets/cosmetic_sets",
        completed: row.completed,
        id: `pet-cosmetic:${row.id}`,
        nameId: row.id,
      },
      locale,
    ),
  petSkin: (row, locale) =>
    collectible(
      { chunk: "pets/skins", completed: row.completed, id: `pet-skin:${row.id}`, nameId: row.id },
      locale,
    ),
  variant: (row, locale) => {
    const nameId = animalNameId(row.animalId, "variants", row.variantId);
    const name = getName("animals", nameId, locale);
    return {
      englishName: getName("animals", nameId, "en"),
      localizedName: name,
      result: () => ({
        available: true,
        category: "animals",
        completed: row.completed,
        detail: getName("animals", animalNameId(row.animalId, "core"), locale),
        id: `${row.animalId}:${row.variantId}`,
        name,
      }),
    };
  },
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

/**
 * A pet or mount collectible (a Mistmare perk included): its name is also its full name, so ranking
 * reads it unqualified.
 */
const collectible = <Chunk extends "mount" | "perks" | "pets/cosmetic_sets" | "pets/skins">(
  {
    chunk,
    completed,
    id,
    nameId,
  }: { chunk: Chunk; completed: boolean; id: string; nameId: LocalizedCategoryId[Chunk] },
  locale: LocaleCode,
): SearchCandidate => {
  const name = getName(chunk, nameId, locale);
  return {
    englishName: getName(chunk, nameId, "en"),
    localizedName: name,
    result: () => ({ available: true, category: "animals", completed, fullName: name, id, name }),
  };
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
  }: { category: Category; completed: boolean; id: LocalizedCategoryId[Category]; sprite?: ItemId },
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
  searchAnimals,
  searchCosmetics,
  searchMuseum,
  searchQuests,
  searchRecipes,
  searchVillagers,
};
