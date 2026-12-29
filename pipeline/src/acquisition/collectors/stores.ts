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

const collectStoreSources = (
  fiddle: ParsedGameData,
  requirementContext: RequirementContext,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  recipes: RecipeAcquisitionContext,
): void => {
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
  const bundleListings = new Map<
    string,
    {
      availability?: AvailabilityCondition;
      bundleItemId: ItemId;
      stockGate?: VisibilityCondition;
      storeId: StoreId;
    }
  >();
  forEachStockEntry(fiddle, (storeId, entry, season) => {
    const seasonAvailability: AvailabilityCondition | undefined =
      season === undefined
        ? undefined
        : { seasons: [expectOneOf(SEASONS, season, `stores.${storeId} season`)], type: "season" };
    const obj = isRecord(entry) ? entry : undefined;
    let itemId: string | undefined;
    if (typeof entry === "string") {
      itemId = entry;
    } else if (typeof obj?.item === "string") {
      itemId = obj.item;
    }
    const bundle = hasText(itemId) ? bundleByItem.get(itemId) : undefined;
    if (bundle) {
      const projected = projectStockRequirements(
        obj?.requirements,
        `${storeId}/${itemId}`,
        requirementContext,
      );
      const listing = {
        availability: combineAvailability(seasonAvailability, projected.availability),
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
    }
    processStoreEntry(
      entry,
      storeId,
      seasonAvailability,
      requirementContext,
      accumulator,
      cosmeticAccumulator,
      animalCosmeticAccumulator,
      recipes,
    );
  });
  const addBundleSources = (itemId: string, tags: string[]): void => {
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
    addBundleSources(itemId, tags);
  }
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

const processStoreEntry = (
  entry: unknown,
  storeId: string,
  baseAvailability: AvailabilityCondition | undefined,
  requirementContext: RequirementContext,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  recipes: RecipeAcquisitionContext,
): void => {
  if (typeof entry === "string") {
    const source = buildStoreSource(storeId, baseAvailability);
    accumulator.add(toItemId(entry), source);
    return;
  }

  if (!isRecord(entry)) {
    return;
  }

  const scrollTarget = scrollTargetOf(entry);
  const includedRecipeId =
    entry.include_recipe === true && typeof entry.item === "string"
      ? recipes.recipeIdByItemId.get(entry.item)
      : undefined;
  const recipeTarget = scrollTarget ?? includedRecipeId;
  if (recipeTarget !== undefined) {
    const projected = projectStockRequirements(
      entry.requirements,
      `${storeId}/${recipeTarget}`,
      requirementContext,
    );
    const availability = combineAvailability(baseAvailability, projected.availability);
    const source: Source = {
      ...buildStoreSource(storeId, availability),
      ...(projected.visibility.type === "always" ? {} : { stockGate: projected.visibility }),
    };
    if (scrollTarget !== undefined) {
      addRecipeScrollSource(scrollTarget, source, recipes, `stores/${storeId}`);
    } else if (includedRecipeId !== undefined) {
      recipes.sources.add(includedRecipeId, source);
    }
    if (entry.item === undefined) {
      return;
    }
  }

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
    return;
  }

  const itemId = optionalField(entry, "item", toItemId);
  const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
  const targetId = itemId ?? cosmeticId;
  if (targetId === undefined) {
    return;
  }

  const requirementAvailability = projectStockRequirements(
    entry.requirements,
    `${storeId}/${targetId}`,
    requirementContext,
  ).availability;

  const availability = combineAvailability(baseAvailability, requirementAvailability);
  const source = buildStoreSource(storeId, availability);

  if (cosmeticId === undefined) {
    accumulator.add(toItemId(targetId), source);
  } else {
    cosmeticAccumulator.add(toCosmeticId(targetId), source);
  }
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
