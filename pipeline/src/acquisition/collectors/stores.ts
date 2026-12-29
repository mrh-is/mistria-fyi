import { simplifyAvailabilityCondition } from "#lib/engine/availability-condition.js";

import { expectStringArray } from "../../data-shapes.js";
import { forEachItem, forEachStockEntry } from "../../extractor-helpers.js";
import { sourceFileFor } from "../../parse/parse-fiddle.js";
import { parseRequirements } from "../../parse/requirements.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import { projectRequirements } from "../requirement-projector.js";

import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import type { AnimalId, CosmeticId, ItemId, Season, StoreId } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import type { SourceFieldLocation } from "../../data-shapes.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { RequirementContext } from "../../parse/requirements.js";
import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import type { PipelineSource as Source } from "../pipeline-source.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";

export function collectStoreSources(
  fiddle: ParsedGameData,
  requirementContext: RequirementContext,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  recipes: RecipeAcquisitionContext,
): void {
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
      season === undefined ? undefined : { seasons: [season as Season], type: "season" };
    const obj =
      typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>) : undefined;
    let itemId: string | undefined;
    if (typeof entry === "string") {
      itemId = entry;
    } else if (typeof obj?.item === "string") {
      itemId = obj.item;
    }
    const bundle = itemId ? bundleByItem.get(itemId) : undefined;
    if (bundle) {
      const projected = projectStockRequirements(
        obj?.requirements,
        `${storeId}/${itemId}`,
        requirementContext,
      );
      const listing = {
        availability: combineAvailability(seasonAvailability, projected.availability),
        bundleItemId: itemId as ItemId,
        storeId: storeId as StoreId,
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
  for (const [itemId, tags] of recipeProductTags) {
    const recipeId = recipes.recipeIdByItemId.get(itemId);
    if (!recipeId) {
      continue;
    }
    for (const [setTag, listing] of bundleListings) {
      if (!tags.includes(setTag)) {
        continue;
      }
      recipes.sources.add(recipeId, {
        bundleItemId: listing.bundleItemId,
        storeId: listing.storeId,
        type: "scroll_bundle",
        ...(listing.availability ? { availability: listing.availability } : {}),
        ...(listing.stockGate ? { stockGate: listing.stockGate } : {}),
      });
    }
  }
}

function buildStoreSource(
  storeId: string,
  availability: AvailabilityCondition | undefined,
): Source {
  return {
    ...(availability ? { availability } : {}),
    storeId: storeId as StoreId,
    type: "store",
  };
}

function combineAvailability(
  base: AvailabilityCondition | undefined,
  requirement: AvailabilityCondition | undefined,
): AvailabilityCondition | undefined {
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
}

function processStoreEntry(
  entry: unknown,
  storeId: string,
  baseAvailability: AvailabilityCondition | undefined,
  requirementContext: RequirementContext,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  animalCosmeticAccumulator: AnimalCosmeticSourceAccumulator,
  recipes: RecipeAcquisitionContext,
): void {
  if (typeof entry === "string") {
    const source = buildStoreSource(storeId, baseAvailability);
    accumulator.add(entry as ItemId, source);
    return;
  }

  if (typeof entry !== "object" || entry === null) {
    return;
  }
  const obj = entry as Record<string, unknown>;

  const scrollTarget = obj.recipe_scroll ?? obj.crafting_scroll;
  const includedRecipeId =
    obj.include_recipe === true && typeof obj.item === "string"
      ? recipes.recipeIdByItemId.get(obj.item)
      : undefined;
  const recipeTarget = typeof scrollTarget === "string" ? scrollTarget : includedRecipeId;
  if (recipeTarget) {
    const projected = projectStockRequirements(
      obj.requirements,
      `${storeId}/${recipeTarget}`,
      requirementContext,
    );
    const availability = combineAvailability(baseAvailability, projected.availability);
    const source: Source = {
      ...buildStoreSource(storeId, availability),
      ...(projected.visibility.type === "always" ? {} : { stockGate: projected.visibility }),
    };
    if (typeof scrollTarget === "string") {
      addRecipeScrollSource(scrollTarget, source, recipes, `stores/${storeId}`);
    } else if (includedRecipeId) {
      recipes.sources.add(includedRecipeId, source);
    }
    if (!obj.item) {
      return;
    }
  }

  const animalCosmeticId = obj.animal_cosmetic as CosmeticId | undefined;
  const animalId = obj.animal as AnimalId | undefined;
  if (animalCosmeticId && animalId && animalCosmeticAccumulator) {
    const requirementAvailability = projectStockRequirements(
      obj.requirements,
      `${storeId}/${animalId}:${animalCosmeticId}`,
      requirementContext,
    ).availability;
    const availability = combineAvailability(baseAvailability, requirementAvailability);
    const source = buildStoreSource(storeId, availability);
    animalCosmeticAccumulator.add(animalId, animalCosmeticId, source);
    return;
  }

  const itemId = obj.item as ItemId | undefined;
  const cosmeticId = obj.cosmetic as CosmeticId | undefined;
  const targetId = itemId ?? cosmeticId;
  if (!targetId) {
    return;
  }

  const requirementAvailability = projectStockRequirements(
    obj.requirements,
    `${storeId}/${targetId}`,
    requirementContext,
  ).availability;

  const availability = combineAvailability(baseAvailability, requirementAvailability);
  const source = buildStoreSource(storeId, availability);

  if (cosmeticId && cosmeticAccumulator) {
    cosmeticAccumulator.add(targetId as CosmeticId, source);
  } else {
    accumulator.add(targetId as ItemId, source);
  }
}

export function projectStockRequirements(
  requirements: unknown,
  entityId: string,
  context: RequirementContext,
): { availability: AvailabilityCondition | undefined; visibility: VisibilityCondition } {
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
}
