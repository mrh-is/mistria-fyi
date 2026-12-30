import type { Source } from "#lib/types/acquisition.js";
import { isRecord } from "#lib/utils/record.js";

import { optionalField, tableAt } from "../../data-shapes.js";
import { toCosmeticId, toItemId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import type { RecipeRewardTargets, RewardTargets } from "./reward-targets.js";

const addRenownRecipeSource = (
  reward: Readonly<Record<string, unknown>>,
  index: number,
  recipes: RecipeAcquisitionContext,
): void => {
  if (typeof reward.item === "string") {
    const recipeId = recipes.recipeIdByItemId.get(reward.item);
    if (recipeId !== undefined) {
      recipes.sources.add(recipeId, { level: index + 1, type: "renown" });
    }
  }
};

const addRenownItemOrCosmetic = (
  reward: Readonly<Record<string, unknown>>,
  index: number,
  { accumulator, cosmeticAccumulator }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator">,
): void => {
  const cosmeticId = optionalField(reward, "cosmetic", toCosmeticId);
  const itemId = optionalField(reward, "item", toItemId);
  const targetId = cosmeticId ?? itemId;
  if (targetId === undefined) {
    return;
  }

  const source: Source = {
    level: index + 1,
    type: "renown",
  };

  if (cosmeticId === undefined) {
    accumulator.add(toItemId(targetId), source);
  } else {
    cosmeticAccumulator.add(cosmeticId, source);
  }
};

const collectRenownRewardSources = (fiddle: ParsedGameData, targets: RecipeRewardTargets): void => {
  const { recipes } = targets;
  const renown = tableAt(fiddle, "renown");
  if (!renown) {
    return;
  }

  const rewards: unknown[] = Array.isArray(renown.rewards) ? renown.rewards : [];

  const addRenownReward = (index: number, reward: unknown): void => {
    if (!isRecord(reward)) {
      return;
    }
    addRenownRecipeSource(reward, index, recipes);
    addRenownItemOrCosmetic(reward, index, targets);
  };
  for (const [index, reward] of rewards.entries()) {
    addRenownReward(index, reward);
  }
};

export { collectRenownRewardSources };
