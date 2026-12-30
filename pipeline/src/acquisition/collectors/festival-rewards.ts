import type { Source } from "#lib/types/acquisition.js";
import type { Season } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { lookup } from "#lib/utils/record.js";

import {
  childTables,
  optionalField,
  optionalString,
  tableAt,
  tablesIn,
} from "../../data-shapes.js";
import { scrollTargetOf } from "../../extractor-helpers.js";
import {
  toActivityId,
  toAnimalId,
  toCosmeticId,
  toFestivalId,
  toItemId,
  toStoreId,
} from "../../ids.js";
import { FESTIVAL_SEASON_MAP } from "../../overrides/game-facts.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import type { RewardTargets } from "./reward-targets.js";

const SMALL_ANIMAL_KINDS = ["capybara", "chicken", "duck", "rabbit"];

const LARGE_ANIMAL_KINDS = ["alpaca", "cow", "horse", "sheep"];

const collectAnimalFestivalRewardSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
  animalCosmeticAccumulator?: Stateful<AnimalCosmeticSourceAccumulator>,
): void => {
  const misc = tableAt(fiddle, "misc");
  if (!misc) {
    return;
  }

  const festivalSource: Source = {
    activityId: toActivityId("animal_contest"),
    festivalId: toFestivalId("animal"),
    type: "festival_activity",
  };

  const expandRewards = (rewards: unknown, animalKinds: readonly string[]): void => {
    if (!Array.isArray(rewards)) {
      return;
    }

    const addAnimalFurniture = (entry: Readonly<Record<string, unknown>>): void => {
      const template = optionalString(entry, "placeable");
      if (!hasText(template)) {
        return;
      }

      for (const kind of animalKinds) {
        const itemId = toItemId(template.replace("{AnimalKind}", kind));
        accumulator.add(itemId, festivalSource);
      }

      const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
      if (cosmeticId !== undefined && animalCosmeticAccumulator) {
        for (const kind of animalKinds) {
          animalCosmeticAccumulator.add(toAnimalId(kind), cosmeticId, festivalSource);
        }
      }
    };
    for (const entry of tablesIn(rewards)) {
      addAnimalFurniture(entry);
    }
  };

  expandRewards(misc.small_animal_festival_rewards, SMALL_ANIMAL_KINDS);
  expandRewards(misc.large_animal_festival_rewards, LARGE_ANIMAL_KINDS);
};

const addFestivalItemOrCosmetic = (
  entry: Readonly<Record<string, unknown>>,
  source: Source,
  { accumulator, cosmeticAccumulator }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator">,
): void => {
  const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
  const itemId = optionalField(entry, "item", toItemId);
  const targetId = cosmeticId ?? itemId;
  if (targetId === undefined) {
    return;
  }

  if (cosmeticId === undefined) {
    accumulator.add(toItemId(targetId), source);
  } else {
    cosmeticAccumulator.add(cosmeticId, source);
  }
};

const addFestivalAnimalCosmetic = (
  entry: Readonly<Record<string, unknown>>,
  source: Source,
  animalCosmeticAccumulator: Stateful<AnimalCosmeticSourceAccumulator>,
): boolean => {
  const animalCosmeticId = optionalField(entry, "animal_cosmetic", toCosmeticId);
  const animalId = optionalField(entry, "animal", toAnimalId);
  if (animalCosmeticId !== undefined && animalId !== undefined) {
    animalCosmeticAccumulator.add(animalId, animalCosmeticId, source);
    return true;
  }
  return false;
};

const addFestivalStockEntry = (
  entry: Readonly<Record<string, unknown>>,
  {
    season,
    festivalId,
    storeId,
  }: Readonly<{ festivalId: string; season: Season | undefined; storeId: string }>,
  targets: RewardTargets,
): void => {
  const { animalCosmeticAccumulator, recipes } = targets;
  const source: Source = {
    ...(season ? { availability: { seasons: [season], type: "season" as const } } : {}),
    festivalId: toFestivalId(festivalId),
    storeId: toStoreId(storeId),
    type: "festival",
  };
  const scrollTarget = scrollTargetOf(entry);
  if (scrollTarget !== undefined) {
    addRecipeScrollSource(scrollTarget, source, {
      context: recipes,
      sourcePath: `festivals/${festivalId}/${storeId}`,
    });
    return;
  }

  if (addFestivalAnimalCosmetic(entry, source, animalCosmeticAccumulator)) {
    return;
  }

  addFestivalItemOrCosmetic(entry, source, targets);
};

const addFestivalStock = (
  [festivalId, fest]: readonly [string, Readonly<Record<string, unknown>>],
  targets: RewardTargets,
): void => {
  const stocks = tableAt(fest, "stocks");
  if (!stocks) {
    return;
  }

  const season = lookup(FESTIVAL_SEASON_MAP, festivalId);

  const realStores = Object.entries(stocks).filter(([storeId]) => storeId !== "default");
  for (const [storeId, stockData] of realStores) {
    for (const entry of tablesIn(stockData)) {
      addFestivalStockEntry(entry, { festivalId, season, storeId }, targets);
    }
  }
};

const collectFestivalStockSources = (fiddle: ParsedGameData, targets: RewardTargets): void => {
  const festivals = tableAt(fiddle, "festivals");
  if (!festivals) {
    return;
  }

  const realFestivals = childTables(festivals).filter(([festivalId]) => festivalId !== "default");
  for (const [festivalId, fest] of realFestivals) {
    addFestivalStock([festivalId, fest], targets);
  }
};

export { collectAnimalFestivalRewardSources, collectFestivalStockSources };
