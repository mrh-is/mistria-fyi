import { hasText } from "#lib/utils/has-text.js";
import { isNonEmptyArray, isRecord } from "#lib/utils/record.js";

import {
  childTables,
  expectString,
  optionalField,
  optionalString,
  stringsIn,
  tableAt,
  tableEntries,
  tablesIn,
} from "../../data-shapes.js";
import { forEachItem, minesBiomeId, scrollTargetOf } from "../../extractor-helpers.js";
import {
  toCosmeticId,
  toItemId,
  toLocationId,
  toPerkId,
  toTreasureChestTierId,
} from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";

const collectExplorationSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  recipes: RecipeAcquisitionContext,
): void => {
  collectMineBiomeSources(fiddle, accumulator, cosmeticAccumulator, recipes);
  collectPerfectOreSources(fiddle, accumulator);
  collectWishingWellSources(fiddle, accumulator, cosmeticAccumulator, recipes);
  collectFishingChestSources(fiddle, accumulator, cosmeticAccumulator, recipes);
  collectArtifactDigSources(fiddle, accumulator);
  collectArtifactReplicaSources(fiddle, accumulator);
  collectEquipmentCosmeticSources(fiddle, cosmeticAccumulator);
};

const collectArtifactDigSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const artifacts = tableAt(fiddle, "artifacts");
  if (!artifacts) {
    return;
  }

  const loot = tableAt(artifacts, "loot");
  if (!loot) {
    return;
  }

  const locations = tableAt(artifacts, "locations");

  for (const [itemId] of Object.entries(loot)) {
    const locationIds = locations
      ? Object.entries(locations)
          .filter(([, setName]) => {
            const setItems = getArtifactSetItems(
              fiddle,
              expectString(setName, { fieldPath: "artifacts.locations", sourcePath: "fiddle" }),
            );
            return setItems.includes(itemId);
          })
          .map(([locId]) => toLocationId(locId))
      : undefined;

    accumulator.add(toItemId(itemId), {
      ...(locationIds && isNonEmptyArray(locationIds) ? { locationIds } : {}),
      type: "artifact_dig",
    });
  }
};

const collectArtifactReplicaSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const replicaSet = tableAt(fiddle, "items", "furniture", "artifact_replica_set");
  if (!replicaSet) {
    return;
  }

  const replicaIds = Object.keys(replicaSet).filter((replicaId) => replicaId !== "default");
  for (const replicaId of replicaIds) {
    const originalId = replicaId.replace("artifact_replica_", "");
    accumulator.add(toItemId(replicaId), {
      originalItemId: toItemId(originalId),
      type: "artifact_replicator",
    });
  }
};

const collectEquipmentCosmeticSources = (
  fiddle: ParsedGameData,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
): void => {
  forEachItem(fiddle, (itemId, item) => {
    const cosmeticToUnlock = optionalString(item, "cosmetic_to_unlock");
    if (hasText(cosmeticToUnlock)) {
      cosmeticAccumulator.add(toCosmeticId(cosmeticToUnlock), {
        itemId: toItemId(itemId),
        type: "equipment",
      });
    }
  });
};

const collectFishingChestSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  recipes: RecipeAcquisitionContext,
): void => {
  const fishing = tableAt(fiddle, "fishing");
  if (!fishing) {
    return;
  }

  const chestTables = tableAt(fishing, "chest_tables");
  if (!chestTables) {
    return;
  }

  for (const [tier, table] of tableEntries(chestTables)) {
    const items = Array.isArray(table.items) ? table.items : [];

    const addChestEntry = (entry: Record<string, unknown>): void => {
      const kind = optionalString(entry, "kind");

      if (kind === "cosmetic") {
        const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
        if (cosmeticId !== undefined) {
          cosmeticAccumulator.add(cosmeticId, {
            tier: toTreasureChestTierId(tier),
            type: "treasure_chest",
          });
        }
        return;
      }

      if (kind === "recipe") {
        if (typeof entry.value === "string") {
          addRecipeScrollSource(
            entry.value,
            { tier: toTreasureChestTierId(tier), type: "treasure_chest" },
            recipes,
            `fishing/chest_tables/${tier}`,
          );
        }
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
  }
};

const collectMineBiomeSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  recipes: RecipeAcquisitionContext,
): void => {
  const dungeons = tableAt(fiddle, "dungeons");
  if (!dungeons) {
    return;
  }

  const inner = tableAt(dungeons, "dungeons");
  const biomes = inner?.biomes ?? dungeons.biomes;
  if (!Array.isArray(biomes)) {
    return;
  }

  const addBiomeSources = (index: number, biome: unknown): void => {
    if (!isRecord(biome)) {
      return;
    }

    const name = optionalString(biome, "name") ?? `Biome ${index + 1}`;
    const biomeId = minesBiomeId(name);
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

    const cosmetics = Array.isArray(biome.cosmetics)
      ? biome.cosmetics.filter((value): value is string => typeof value === "string")
      : [];
    for (const cosmeticId of cosmetics) {
      cosmeticAccumulator.add(toCosmeticId(cosmeticId), { biomeId, type: "mine" });
    }

    const armor = Array.isArray(biome.armor)
      ? biome.armor.filter((value): value is string => typeof value === "string")
      : [];
    for (const itemId of armor) {
      accumulator.add(toItemId(itemId), { biomeId, type: "mine" });
    }

    const furniture = Array.isArray(biome.furniture)
      ? biome.furniture.filter((value): value is string => typeof value === "string")
      : [];
    for (const itemId of furniture) {
      accumulator.add(toItemId(itemId), { biomeId, type: "mine" });
    }

    const dungeonDelicacies = Array.isArray(biome.dungeon_delicacies)
      ? biome.dungeon_delicacies.filter((value): value is string => typeof value === "string")
      : [];
    for (const itemId of dungeonDelicacies) {
      accumulator.add(toItemId(itemId), { biomeId, type: "mine" });
    }

    const tasteMaker = Array.isArray(biome.taste_maker)
      ? biome.taste_maker.filter((value): value is string => typeof value === "string")
      : [];
    for (const itemId of tasteMaker) {
      accumulator.add(toItemId(itemId), { biomeId, type: "mine" });
    }
  };
  for (const [index, biome] of biomes.entries()) {
    addBiomeSources(index, biome);
  }
};

const collectPerfectOreSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const dungeons = tableAt(fiddle, "dungeons");
  if (!dungeons) {
    return;
  }

  const inner = tableAt(dungeons, "dungeons");
  const biomes = inner?.biomes ?? dungeons.biomes;
  if (!Array.isArray(biomes)) {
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
      const base = mineralKey.replace("ore_", "");
      const candidates = [`perfect_${base}_ore`, `perfect_${base}`];
      for (const candidate of candidates) {
        if (perfectItems.has(candidate)) {
          accumulator.add(toItemId(candidate), { biomeId, type: "mine" });
          perfectItems.delete(candidate);
          break;
        }
      }
    }
  };
  for (const [index, biome] of biomes.entries()) {
    addPerfectOres(index, biome);
  }
};

const collectWishingWellSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator: SourceAccumulator<"cosmetics">,
  recipes: RecipeAcquisitionContext,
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

  for (const [, tierData] of childTables(wishingWell)) {
    for (const [rollKey, cost] of rollCosts) {
      const roll = tierData[rollKey];
      for (const entry of tablesIn(roll)) {
        const scrollTarget = scrollTargetOf(entry);
        if (scrollTarget !== undefined) {
          addRecipeScrollSource(
            scrollTarget,
            { cost, type: "wishing_well" },
            recipes,
            "wishing_well",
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
      }
    }
  }
};

const getArtifactSetItems = (fiddle: ParsedGameData, setName: string): string[] => {
  const wings = tableAt(fiddle, "museum_wings");
  if (!wings) {
    return [];
  }

  for (const wing of tablesIn(Object.values(wings))) {
    const set = tableAt(tableAt(wing, "sets"), setName);
    if (set && Array.isArray(set.items)) {
      return stringsIn(set.items);
    }
  }
  return [];
};

const requireNumber = (value: unknown, path: string): number => {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`Invalid or missing numeric value "${path}"`);
  }
  return value;
};

export { collectExplorationSources };
