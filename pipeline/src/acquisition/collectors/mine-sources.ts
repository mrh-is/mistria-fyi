import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { optionalString, stringsIn, tableAt } from "../../data-shapes.js";
import { forEachItem, minesBiomeId } from "../../extractor-helpers.js";
import { toCosmeticId, toItemId, toPerkId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import type { ExplorationTargets } from "./exploration-targets.js";

const collectBiomeRecipes = (
  biome: Readonly<Record<string, unknown>>,
  biomeId: ReturnType<typeof minesBiomeId>,
  recipes: RecipeAcquisitionContext,
): void => {
  for (const [arrayKey, source] of [
    ["taste_maker", { biomeId, perkId: toPerkId("taste_maker"), type: "mines_chest" }],
    ["furniture", { biomeId, perkId: toPerkId("natural_beauty"), type: "mines_dig_site" }],
  ] as const) {
    const products = Array.isArray(biome[arrayKey]) ? biome[arrayKey] : [];
    const productIds = products.filter((product) => typeof product === "string");
    for (const product of productIds) {
      const recipeId = recipes.recipeIdByItemId.get(product);
      if (recipeId !== undefined) {
        recipes.sources.add(recipeId, source);
      }
    }
  }
};

const collectBiomeItems = (
  biome: Readonly<Record<string, unknown>>,
  biomeId: ReturnType<typeof minesBiomeId>,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  for (const key of ["armor", "furniture", "dungeon_delicacies", "taste_maker"]) {
    const raw = biome[key];
    const itemIds = Array.isArray(raw)
      ? raw.filter((value): value is string => typeof value === "string")
      : [];
    for (const itemId of itemIds) {
      accumulator.add(toItemId(itemId), { biomeId, type: "mine" });
    }
  }
};

const readExplorationBiomes = (fiddle: ParsedGameData): undefined | unknown[] => {
  const dungeons = tableAt(fiddle, "dungeons");
  if (!dungeons) {
    return;
  }

  const inner = tableAt(dungeons, "dungeons");
  const biomes = inner?.biomes ?? dungeons.biomes;
  return Array.isArray(biomes) ? biomes : undefined;
};

const collectMineBiomeSources = (
  fiddle: ParsedGameData,
  { accumulator, cosmeticAccumulator, recipes }: ExplorationTargets,
): void => {
  const biomes = readExplorationBiomes(fiddle);
  if (!biomes) {
    return;
  }

  const addBiomeSources = (index: number, biome: unknown): void => {
    if (!isRecord(biome)) {
      return;
    }

    const name = optionalString(biome, "name") ?? `Biome ${index + 1}`;
    const biomeId = minesBiomeId(name);
    collectBiomeRecipes(biome, biomeId, recipes);

    const cosmetics = Array.isArray(biome.cosmetics)
      ? biome.cosmetics.filter((value): value is string => typeof value === "string")
      : [];
    for (const cosmeticId of cosmetics) {
      cosmeticAccumulator.add(toCosmeticId(cosmeticId), { biomeId, type: "mine" });
    }

    collectBiomeItems(biome, biomeId, accumulator);
  };
  for (const [index, biome] of biomes.entries()) {
    addBiomeSources(index, biome);
  }
};

const addPerfectOreMatch = (
  mineralKey: string,
  biomeId: ReturnType<typeof minesBiomeId>,
  {
    accumulator,
    perfectItems,
  }: Readonly<{
    accumulator: Stateful<SourceAccumulator<"items">>;
    perfectItems: Mutable<Set<string>>;
  }>,
): void => {
  const base = mineralKey.replace("ore_", "");
  const candidates = [`perfect_${base}_ore`, `perfect_${base}`];
  for (const candidate of candidates) {
    if (perfectItems.has(candidate)) {
      accumulator.add(toItemId(candidate), { biomeId, type: "mine" });
      perfectItems.delete(candidate);
      break;
    }
  }
};

const collectPerfectOreSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
): void => {
  const biomes = readExplorationBiomes(fiddle);
  if (!biomes) {
    return;
  }

  const perfectItems = new Set<string>();
  forEachItem(fiddle, (itemId, item) => {
    const tags = stringsIn(item.tags);
    if (itemId.startsWith("perfect_") && tags.includes("archaeology")) {
      perfectItems.add(itemId);
    }
  });

  const addPerfectOres = (index: number, biome: unknown): void => {
    if (!isRecord(biome)) {
      return;
    }

    const name = optionalString(biome, "name") ?? `Biome ${index + 1}`;
    const biomeId = minesBiomeId(name);

    const mineralKeys = [optionalString(biome, "ore"), optionalString(biome, "gem")].filter(
      (mineralKey) => hasText(mineralKey),
    );
    for (const mineralKey of mineralKeys) {
      addPerfectOreMatch(mineralKey, biomeId, { accumulator, perfectItems });
    }
  };
  for (const [index, biome] of biomes.entries()) {
    addPerfectOres(index, biome);
  }
};

export { collectMineBiomeSources, collectPerfectOreSources };
