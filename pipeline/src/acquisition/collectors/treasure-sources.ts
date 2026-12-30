import { hasText } from "#lib/utils/has-text.js";
import type { Stateful } from "#lib/utils/mutable.js";

import {
  childTables,
  optionalField,
  optionalString,
  tableAt,
  tableEntries,
  tablesIn,
} from "../../data-shapes.js";
import { scrollTargetOf } from "../../extractor-helpers.js";
import { toCosmeticId, toItemId, toTreasureChestTierId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import type { ExplorationTargets } from "./exploration-targets.js";

const addChestCosmetic = (
  entry: Readonly<Record<string, unknown>>,
  tier: string,
  cosmeticAccumulator: Stateful<SourceAccumulator<"cosmetics">>,
): void => {
  const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
  if (cosmeticId !== undefined) {
    cosmeticAccumulator.add(cosmeticId, {
      tier: toTreasureChestTierId(tier),
      type: "treasure_chest",
    });
  }
};

const addChestRecipe = (
  entry: Readonly<Record<string, unknown>>,
  tier: string,
  recipes: RecipeAcquisitionContext,
): void => {
  if (typeof entry.value === "string") {
    addRecipeScrollSource(
      entry.value,
      { tier: toTreasureChestTierId(tier), type: "treasure_chest" },
      { context: recipes, sourcePath: `fishing/chest_tables/${tier}` },
    );
  }
};

const collectFishingChestTier = (
  tier: string,
  table: Readonly<Record<string, unknown>>,
  { accumulator, cosmeticAccumulator, recipes }: ExplorationTargets,
): void => {
  const items = Array.isArray(table.items) ? table.items : [];

  const addChestEntry = (entry: Readonly<Record<string, unknown>>): void => {
    const kind = optionalString(entry, "kind");

    if (kind === "cosmetic") {
      addChestCosmetic(entry, tier, cosmeticAccumulator);
      return;
    }

    if (kind === "recipe") {
      addChestRecipe(entry, tier, recipes);
      return;
    }

    const value = optionalString(entry, "value");
    if (hasText(value) && kind === "item") {
      accumulator.add(toItemId(value), {
        tier: toTreasureChestTierId(tier),
        type: "treasure_chest",
      });
    }
  };
  for (const entry of tablesIn(items)) {
    addChestEntry(entry);
  }
};

const collectFishingChestSources = (
  fiddle: ParsedGameData,
  { accumulator, cosmeticAccumulator, recipes }: ExplorationTargets,
): void => {
  const chestTables = tableAt(fiddle, "fishing", "chest_tables");
  if (!chestTables) {
    return;
  }

  for (const [tier, table] of tableEntries(chestTables)) {
    collectFishingChestTier(tier, table, { accumulator, cosmeticAccumulator, recipes });
  }
};

const collectWishingWellEntry = (
  entry: Readonly<Record<string, unknown>>,
  cost: number,
  { accumulator, cosmeticAccumulator, recipes }: ExplorationTargets,
): void => {
  const scrollTarget = scrollTargetOf(entry);
  if (scrollTarget !== undefined) {
    addRecipeScrollSource(
      scrollTarget,
      { cost, type: "wishing_well" },
      { context: recipes, sourcePath: "wishing_well" },
    );
  }
  if (typeof entry.cosmetic === "string") {
    cosmeticAccumulator.add(toCosmeticId(entry.cosmetic), { cost, type: "wishing_well" });
  }
  const itemId = optionalField(entry, "item", toItemId);
  if (itemId !== undefined) {
    accumulator.add(itemId, {
      cost,
      type: "wishing_well",
    });
  }
};

const collectWishingWellRolls = (
  wishingWell: Readonly<Record<string, unknown>>,
  rollCosts: readonly (readonly [string, number])[],
  targets: ExplorationTargets,
): void => {
  for (const [, tierData] of childTables(wishingWell)) {
    for (const [rollKey, cost] of rollCosts) {
      const roll = tierData[rollKey];
      for (const entry of tablesIn(roll)) {
        collectWishingWellEntry(entry, cost, targets);
      }
    }
  }
};

const collectWishingWellSources = (
  fiddle: ParsedGameData,
  { accumulator, cosmeticAccumulator, recipes }: ExplorationTargets,
): void => {
  const wishingWell = tableAt(fiddle, "wishing_well");
  if (!wishingWell) {
    return;
  }

  const wellMisc = tableAt(fiddle, "misc", "wishing_well");
  const rollCosts: [string, number][] = [
    ["small_roll", requireNumber(wellMisc?.low_price, "misc.wishing_well.low_price")],
    ["large_roll", requireNumber(wellMisc?.high_price, "misc.wishing_well.high_price")],
  ];

  collectWishingWellRolls(wishingWell, rollCosts, { accumulator, cosmeticAccumulator, recipes });
};

const requireNumber = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`Invalid or missing numeric value "${path}"`);
  }
  return value;
};

export { collectFishingChestSources, collectWishingWellSources };
