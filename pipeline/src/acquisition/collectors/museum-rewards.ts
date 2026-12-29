import type { Source } from "#lib/types/acquisition.js";
import { isRecord } from "#lib/utils/record.js";

import { childTables, optionalField, tableAt, tablesIn } from "../../data-shapes.js";
import { scrollTargetOf } from "../../extractor-helpers.js";
import { toCosmeticId, toItemId, toMuseumWingId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import type { RecipeRewardTargets, RewardTargets } from "./reward-targets.js";

const addMuseumItemOrCosmetic = (
  entry: Readonly<Record<string, unknown>>,
  { setCount, wingId }: Readonly<{ setCount: number; wingId: string }>,
  { accumulator, cosmeticAccumulator }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator">,
): void => {
  const cosmeticId = optionalField(entry, "cosmetic", toCosmeticId);
  const itemId = optionalField(entry, "item", toItemId);
  const targetId = cosmeticId ?? itemId;
  if (targetId === undefined) {
    return;
  }

  const source: Source = {
    setCount,
    type: "museum_donation",
    wingId: toMuseumWingId(wingId),
  };

  if (cosmeticId === undefined) {
    accumulator.add(toItemId(targetId), source);
  } else {
    cosmeticAccumulator.add(cosmeticId, source);
  }
};

const addDonationEntries = (
  entries: readonly unknown[],
  { setCount, wingId }: Readonly<{ setCount: number; wingId: string }>,
  targets: RecipeRewardTargets,
): void => {
  const { recipes } = targets;
  const addDonationEntry = (entry: Readonly<Record<string, unknown>>): void => {
    const scrollTarget = scrollTargetOf(entry);
    if (scrollTarget !== undefined) {
      addRecipeScrollSource(
        scrollTarget,
        {
          setCount,
          type: "museum_donation",
          wingId: toMuseumWingId(wingId),
        },
        { context: recipes, sourcePath: `museum_wings/${wingId}` },
      );
      return;
    }

    addMuseumItemOrCosmetic(entry, { setCount, wingId }, targets);
  };
  for (const entry of tablesIn(entries)) {
    addDonationEntry(entry);
  }
};

const addMuseumWingRewards = (
  [wingId, wing]: readonly [string, Readonly<Record<string, unknown>>],
  targets: RecipeRewardTargets,
): void => {
  const rewards: unknown[] = Array.isArray(wing.rewards) ? wing.rewards : [];

  const addDonationReward = (index: number, reward: unknown): void => {
    if (!isRecord(reward)) {
      return;
    }

    const entries = Array.isArray(reward.entries) ? reward.entries : [];
    const setCount = index + 1;

    addDonationEntries(entries, { setCount, wingId }, targets);
  };
  for (const [index, reward] of rewards.entries()) {
    addDonationReward(index, reward);
  }
};

const collectMuseumDonationRewardSources = (
  fiddle: ParsedGameData,
  targets: RecipeRewardTargets,
): void => {
  const wings = tableAt(fiddle, "museum_wings");
  if (!wings) {
    return;
  }

  for (const [wingId, wing] of childTables(wings)) {
    addMuseumWingRewards([wingId, wing], targets);
  }
};

export { collectMuseumDonationRewardSources };
