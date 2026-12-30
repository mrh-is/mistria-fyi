import type { Stateful } from "#lib/utils/mutable.js";

import {
  childTables,
  optionalField,
  optionalNumber,
  tableAt,
  tablesIn,
} from "../../data-shapes.js";
import { scrollTargetOf } from "../../extractor-helpers.js";
import { toAnimalId, toCosmeticId, toItemId, toPetCosmeticSetId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import type { RewardTargets } from "./reward-targets.js";

const DEFAULT_LOW_PRICE = 10;

const readChickenStatueCosts = (
  fiddle: ParsedGameData,
  chickenStatue: Readonly<Record<string, unknown>>,
) => {
  const misc = tableAt(fiddle, "misc");
  const chickenMisc = tableAt(misc, "chicken_statue") ?? {};
  if (tableAt(chickenStatue, "common")) {
    for (const [key, value] of [
      ["low_price", chickenMisc.low_price],
      ["high_price", chickenMisc.high_price],
    ] as const) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        throw new TypeError(`Invalid or missing numeric value "misc.chicken_statue.${key}"`);
      }
    }
  }
  const lowCost = optionalNumber(chickenMisc, "low_price") ?? DEFAULT_LOW_PRICE;
  const highCost = optionalNumber(chickenMisc, "high_price") ?? lowCost;
  return { highCost, lowCost };
};

const addChickenStatueCosmetics = (
  entry: Readonly<Record<string, unknown>>,
  cost: number,
  {
    animalCosmeticAccumulator,
    petCosmeticAccumulator,
  }: Readonly<{
    animalCosmeticAccumulator: Stateful<AnimalCosmeticSourceAccumulator>;
    petCosmeticAccumulator: Stateful<SourceAccumulator<"petCosmetics">>;
  }>,
): void => {
  const animalCosmeticId = optionalField(entry, "animal_cosmetic", toCosmeticId);
  const animalId = optionalField(entry, "animal", toAnimalId);
  if (animalCosmeticId !== undefined && animalId !== undefined) {
    animalCosmeticAccumulator.add(animalId, animalCosmeticId, {
      cost,
      type: "chicken_statue",
    });
  }

  const petCosmeticId = optionalField(entry, "pet_cosmetic", toPetCosmeticSetId);
  if (petCosmeticId !== undefined) {
    petCosmeticAccumulator.add(petCosmeticId, {
      cost,
      type: "chicken_statue",
    });
  }
};

type ChickenStatueTargets = {
  readonly petCosmeticAccumulator: Stateful<SourceAccumulator<"petCosmetics">>;
} & Omit<RewardTargets, "cosmeticAccumulator">;

const addChickenStatueRoll = (
  entry: Readonly<Record<string, unknown>>,
  cost: number,
  targets: ChickenStatueTargets,
): void => {
  const { accumulator, recipes } = targets;
  const scrollTarget = scrollTargetOf(entry);
  if (scrollTarget !== undefined) {
    addRecipeScrollSource(
      scrollTarget,
      { cost, type: "chicken_statue" },
      { context: recipes, sourcePath: "chicken_statue" },
    );
  }

  const itemId = optionalField(entry, "item", toItemId);
  if (itemId !== undefined) {
    accumulator.add(itemId, { cost, type: "chicken_statue" });
  }

  addChickenStatueCosmetics(entry, cost, targets);
};

const collectChickenStatueRolls = (
  chickenStatue: Readonly<Record<string, unknown>>,
  { highCost, lowCost }: Readonly<ReturnType<typeof readChickenStatueCosts>>,
  targets: ChickenStatueTargets,
): void => {
  for (const [, tier] of childTables(chickenStatue)) {
    for (const rollKey of ["small_roll", "large_roll"]) {
      const cost = rollKey === "small_roll" ? lowCost : highCost;
      const rolls = tier[rollKey];
      for (const entry of tablesIn(rolls)) {
        addChickenStatueRoll(entry, cost, targets);
      }
    }
  }
};

const collectChickenStatueLootSources = (
  fiddle: ParsedGameData,
  targets: ChickenStatueTargets,
): void => {
  const chickenStatue = tableAt(fiddle, "chicken_statue");
  if (!chickenStatue) {
    return;
  }

  const costs = readChickenStatueCosts(fiddle, chickenStatue);

  collectChickenStatueRolls(chickenStatue, costs, targets);
};

export { collectChickenStatueLootSources };
export type { ChickenStatueTargets };
