import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { expectOneOf, optionalField } from "../../data-shapes.js";
import { forEachStockEntry, scrollTargetOf } from "../../extractor-helpers.js";
import { toAnimalId, toCosmeticId, toItemId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { RequirementContext } from "../../parse/requirements.js";
import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import type { PipelineSource as Source } from "../pipeline-source.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import { addBundleSources, indexScrollBundles, readScrollBundleListing } from "./scroll-bundles.js";
import type { BundleListing } from "./scroll-bundles.js";
import type { StoreStockContext } from "./store-stock.js";
import { buildStoreSource, combineAvailability, projectStockRequirements } from "./store-stock.js";

interface StoreSourceTargets {
  readonly accumulator: Stateful<SourceAccumulator<"items">>;
  readonly animalCosmeticAccumulator: Stateful<AnimalCosmeticSourceAccumulator>;
  readonly cosmeticAccumulator: Stateful<SourceAccumulator<"cosmetics">>;
  readonly recipes: RecipeAcquisitionContext;
}

const collectStoreSources = (
  fiddle: ParsedGameData,
  requirementContext: RequirementContext,
  targets: StoreSourceTargets,
): void => {
  const { recipes } = targets;
  const { bundleByItem, recipeProductTags } = indexScrollBundles(fiddle, recipes);
  const bundleListings = new Map<string, BundleListing>();
  forEachStockEntry(fiddle, (storeId, entry, season) => {
    const seasonAvailability: AvailabilityCondition | undefined =
      season === undefined
        ? undefined
        : { seasons: [expectOneOf(SEASONS, season, `stores.${storeId} season`)], type: "season" };
    readScrollBundleListing(
      entry,
      { baseAvailability: seasonAvailability, requirementContext, storeId },
      { bundleByItem, bundleListings },
    );
    processStoreEntry(
      entry,
      { baseAvailability: seasonAvailability, requirementContext, storeId },
      targets,
    );
  });
  addBundleSources(recipeProductTags, bundleListings, recipes);
};

const buildStoreRecipeSource = (
  requirements: unknown,
  recipeTarget: string,
  { baseAvailability, requirementContext, storeId }: StoreStockContext,
): Source => {
  const projected = projectStockRequirements(
    requirements,
    `${storeId}/${recipeTarget}`,
    requirementContext,
  );
  const availability = combineAvailability(baseAvailability, projected.availability);
  return {
    ...buildStoreSource(storeId, availability),
    ...(projected.visibility.type === "always" ? {} : { stockGate: projected.visibility }),
  };
};

const addStoreRecipeSource = (
  entry: Readonly<Record<string, unknown>>,
  { baseAvailability, requirementContext, storeId }: StoreStockContext,
  recipes: RecipeAcquisitionContext,
): boolean => {
  const scrollTarget = scrollTargetOf(entry);
  const includedRecipeId =
    entry.include_recipe === true && typeof entry.item === "string"
      ? recipes.recipeIdByItemId.get(entry.item)
      : undefined;
  const recipeTarget = scrollTarget ?? includedRecipeId;
  if (recipeTarget !== undefined) {
    const source = buildStoreRecipeSource(entry.requirements, recipeTarget, {
      baseAvailability,
      requirementContext,
      storeId,
    });
    if (scrollTarget !== undefined) {
      addRecipeScrollSource(scrollTarget, source, {
        context: recipes,
        sourcePath: `stores/${storeId}`,
      });
    } else if (includedRecipeId !== undefined) {
      recipes.sources.add(includedRecipeId, source);
    }
    return entry.item === undefined;
  }
  return false;
};

const addStoreAnimalCosmeticSource = (
  entry: Readonly<Record<string, unknown>>,
  { baseAvailability, requirementContext, storeId }: StoreStockContext,
  animalCosmeticAccumulator: Stateful<AnimalCosmeticSourceAccumulator>,
): boolean => {
  const animalCosmeticId = optionalField(entry, "animal_cosmetic", toCosmeticId);
  const animalId = optionalField(entry, "animal", toAnimalId);
  if (animalCosmeticId !== undefined && animalId !== undefined) {
    const requirementAvailability = projectStockRequirements(
      entry.requirements,
      `${storeId}/${animalId}:${animalCosmeticId}`,
      requirementContext,
    ).availability;
    const availability = combineAvailability(baseAvailability, requirementAvailability);
    const source = buildStoreSource(storeId, availability);
    animalCosmeticAccumulator.add(animalId, animalCosmeticId, source);
    return true;
  }
  return false;
};

const projectStoreSource = (
  requirements: unknown,
  targetId: string,
  { baseAvailability, requirementContext, storeId }: StoreStockContext,
): Source => {
  const requirementAvailability = projectStockRequirements(
    requirements,
    `${storeId}/${targetId}`,
    requirementContext,
  ).availability;

  const availability = combineAvailability(baseAvailability, requirementAvailability);
  return buildStoreSource(storeId, availability);
};

const addStoreItemOrCosmeticSource = (
  entry: Readonly<Record<string, unknown>>,
  { baseAvailability, requirementContext, storeId }: StoreStockContext,
  {
    accumulator,
    cosmeticAccumulator,
  }: Pick<StoreSourceTargets, "accumulator" | "cosmeticAccumulator">,
): void => {
  const itemId = optionalField(entry, "item", toItemId);
  const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
  const targetId = itemId ?? cosmeticId;
  if (targetId === undefined) {
    return;
  }

  const source = projectStoreSource(entry.requirements, targetId, {
    baseAvailability,
    requirementContext,
    storeId,
  });

  if (cosmeticId === undefined) {
    accumulator.add(toItemId(targetId), source);
  } else {
    cosmeticAccumulator.add(toCosmeticId(targetId), source);
  }
};

const processStoreEntry = (
  entry: unknown,
  stock: StoreStockContext,
  { accumulator, animalCosmeticAccumulator, cosmeticAccumulator, recipes }: StoreSourceTargets,
): void => {
  if (typeof entry === "string") {
    const source = buildStoreSource(stock.storeId, stock.baseAvailability);
    accumulator.add(toItemId(entry), source);
    return;
  }

  if (!isRecord(entry)) {
    return;
  }

  if (
    addStoreRecipeSource(entry, stock, recipes) ||
    addStoreAnimalCosmeticSource(entry, stock, animalCosmeticAccumulator)
  ) {
    return;
  }

  addStoreItemOrCosmeticSource(entry, stock, { accumulator, cosmeticAccumulator });
};

export { collectStoreSources };
