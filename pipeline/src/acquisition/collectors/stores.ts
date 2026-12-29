import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";
import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type { ItemId, StoreId } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { hasText } from "#lib/utils/has-text.js";
import { isRecord } from "#lib/utils/record.js";

import { expectOneOf, expectStringArray, optionalField } from "../../data-shapes.js";
import type { SourceFieldLocation } from "../../data-shapes.js";
import { forEachItem, forEachStockEntry, scrollTargetOf } from "../../extractor-helpers.js";
import { toAnimalId, toCosmeticId, toItemId, toStoreId } from "../../ids.js";
import { sourceFileFor } from "../../parse/parse-fiddle.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import { parseRequirements } from "../../parse/requirements.js";
import type { RequirementContext } from "../../parse/requirements.js";
import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import type { PipelineSource as Source } from "../pipeline-source.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import { projectRequirements } from "../requirement-projector.js";
import type { SourceAccumulator } from "../source-accumulator.js";

interface BundleListing {
  availability?: AvailabilityCondition;
  bundleItemId: ItemId;
  stockGate?: VisibilityCondition;
  storeId: StoreId;
}
interface StoreSourceTargets {
  accumulator: SourceAccumulator<"items">;
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator;
  cosmeticAccumulator: SourceAccumulator<"cosmetics">;
  recipes: RecipeAcquisitionContext;
}
interface StoreStockContext {
  baseAvailability: AvailabilityCondition | undefined;
  requirementContext: RequirementContext;
  storeId: string;
}
const indexScrollBundles = (fiddle: ParsedGameData, recipes: RecipeAcquisitionContext) => {
  const bundleByItem = new Map<string, { setTag: string }>();
  const recipeProductTags = new Map<string, string[]>();
  forEachItem(fiddle, (itemId, item, category, subcategory) => {
    if (typeof item.set_unlock === "string") {
      bundleByItem.set(itemId, {
        setTag: item.set_unlock,
      });
    }
    if (recipes.recipeIdByItemId.has(itemId)) {
      recipeProductTags.set(
        itemId,
        item.tags === undefined
          ? []
          : expectStringArray(item.tags, {
              entityId: itemId,
              fieldPath: "tags",
              sourcePath: sourceFileFor(fiddle, `items.${category}.${subcategory}.${itemId}`),
            }),
      );
    }
  });
  return { bundleByItem, recipeProductTags };
};

const recordScrollBundleListing = (
  {
    bundle,
    obj,
    itemId,
  }: {
    bundle: { setTag: string };
    itemId: string | undefined;
    obj: Record<string, unknown> | undefined;
  },
  { baseAvailability, requirementContext, storeId }: StoreStockContext,
  bundleListings: Map<string, BundleListing>,
): void => {
  const projected = projectStockRequirements(
    obj?.requirements,
    `${storeId}/${itemId}`,
    requirementContext,
  );
  const listing = {
    availability: combineAvailability(baseAvailability, projected.availability),
    bundleItemId: toItemId(itemId),
    storeId: toStoreId(storeId),
    ...(projected.visibility.type === "always" ? {} : { stockGate: projected.visibility }),
  };
  const existing = bundleListings.get(bundle.setTag);
  if (existing && JSON.stringify(existing) !== JSON.stringify(listing)) {
    throw new Error(
      `Scroll bundle set "${bundle.setTag}" has conflicting store listings: ${JSON.stringify(existing)} and ${JSON.stringify(listing)}`,
    );
  }
  bundleListings.set(bundle.setTag, listing);
};

const readScrollBundleListing = (
  entry: unknown,
  { baseAvailability, requirementContext, storeId }: StoreStockContext,
  {
    bundleByItem,
    bundleListings,
  }: {
    bundleByItem: ReturnType<typeof indexScrollBundles>["bundleByItem"];
    bundleListings: Map<string, BundleListing>;
  },
): void => {
  const obj = isRecord(entry) ? entry : undefined;
  let itemId: string | undefined;
  if (typeof entry === "string") {
    itemId = entry;
  } else if (typeof obj?.item === "string") {
    itemId = obj.item;
  }
  const bundle = hasText(itemId) ? bundleByItem.get(itemId) : undefined;
  if (bundle) {
    recordScrollBundleListing(
      { bundle, itemId, obj },
      { baseAvailability, requirementContext, storeId },
      bundleListings,
    );
  }
};

const addBundleSources = (
  recipeProductTags: Map<string, string[]>,
  bundleListings: Map<string, BundleListing>,
  recipes: RecipeAcquisitionContext,
): void => {
  const addItemBundleSources = (itemId: string, tags: string[]): void => {
    const recipeId = recipes.recipeIdByItemId.get(itemId);
    if (recipeId === undefined) {
      return;
    }
    const bundledListings = [...bundleListings].filter(([setTag]) => tags.includes(setTag));
    for (const [, listing] of bundledListings) {
      recipes.sources.add(recipeId, {
        bundleItemId: listing.bundleItemId,
        storeId: listing.storeId,
        type: "scroll_bundle",
        ...(listing.availability ? { availability: listing.availability } : {}),
        ...(listing.stockGate ? { stockGate: listing.stockGate } : {}),
      });
    }
  };
  for (const [itemId, tags] of recipeProductTags) {
    addItemBundleSources(itemId, tags);
  }
};

const collectStoreSources = (
  fiddle: ParsedGameData,
  requirementContext: RequirementContext,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  recipes: RecipeAcquisitionContext,
): void => {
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
      { accumulator, animalCosmeticAccumulator, cosmeticAccumulator, recipes },
    );
  });
  addBundleSources(recipeProductTags, bundleListings, recipes);
};

const buildStoreSource = (
  storeId: string,
  availability: AvailabilityCondition | undefined,
): Source => ({
  ...(availability ? { availability } : {}),
  storeId: toStoreId(storeId),
  type: "store",
});

const combineAvailability = (
  base: AvailabilityCondition | undefined,
  requirement: AvailabilityCondition | undefined,
): AvailabilityCondition | undefined => {
  if (!base && !requirement) {
    return undefined;
  }
  if (!base) {
    return requirement;
  }
  if (!requirement) {
    return base;
  }
  if (requirement.type === "always") {
    return base;
  }
  return simplifyAvailabilityCondition({
    conditions: [base, requirement],
    type: "all",
  });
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
  entry: Record<string, unknown>,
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
      addRecipeScrollSource(scrollTarget, source, recipes, `stores/${storeId}`);
    } else if (includedRecipeId !== undefined) {
      recipes.sources.add(includedRecipeId, source);
    }
    return entry.item === undefined;
  }
  return false;
};

const addStoreAnimalCosmeticSource = (
  entry: Record<string, unknown>,
  { baseAvailability, requirementContext, storeId }: StoreStockContext,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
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
  entry: Record<string, unknown>,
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

const projectStockRequirements = (
  requirements: unknown,
  entityId: string,
  context: RequirementContext,
): { availability: AvailabilityCondition | undefined; visibility: VisibilityCondition } => {
  const location: SourceFieldLocation = {
    entityId,
    fieldPath: "requirements",
    sourcePath: "fiddle/stores.toml",
  };
  const expression = parseRequirements(
    requirements,
    context.namedRequirements,
    context.primitivePredicates,
    location,
  );
  const projected = projectRequirements(expression, context, location);
  return {
    availability: requirements === undefined ? undefined : projected.availability,
    visibility: projected.spoilerVisibility,
  };
};

export { collectStoreSources, projectStockRequirements };
