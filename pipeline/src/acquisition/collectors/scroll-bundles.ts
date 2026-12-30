import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import type { ItemId, StoreId } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { expectStringArray } from "../../data-shapes.js";
import { forEachItem } from "../../extractor-helpers.js";
import { toItemId, toStoreId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import { sourceFileFor } from "../../parse/parse-fiddle.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { StoreStockContext } from "./store-stock.js";
import { combineAvailability, projectStockRequirements } from "./store-stock.js";

interface BundleListing {
  readonly availability?: AvailabilityCondition;
  readonly bundleItemId: ItemId;
  readonly stockGate?: VisibilityCondition;
  readonly storeId: StoreId;
}

const indexScrollBundles = (fiddle: ParsedGameData, recipes: RecipeAcquisitionContext) => {
  const bundleByItem = new Map<string, { setTag: string }>();
  const recipeProductTags = new Map<string, string[]>();
  forEachItem(fiddle, (itemId, item, { subCategory: subcategory, topCategory: category }) => {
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
  }: Readonly<{
    bundle: Readonly<{ setTag: string }>;
    itemId: string | undefined;
    obj: Readonly<Record<string, unknown>> | undefined;
  }>,
  { baseAvailability, requirementContext, storeId }: StoreStockContext,
  bundleListings: Mutable<Map<string, BundleListing>>,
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
  }: Readonly<{
    bundleByItem: DeepReadonly<ReturnType<typeof indexScrollBundles>["bundleByItem"]>;
    bundleListings: Mutable<Map<string, BundleListing>>;
  }>,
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
  recipeProductTags: ReadonlyMap<string, readonly string[]>,
  bundleListings: ReadonlyMap<string, BundleListing>,
  recipes: RecipeAcquisitionContext,
): void => {
  const addItemBundleSources = (itemId: string, tags: readonly string[]): void => {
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

export { addBundleSources, indexScrollBundles, readScrollBundleListing };
export type { BundleListing };
