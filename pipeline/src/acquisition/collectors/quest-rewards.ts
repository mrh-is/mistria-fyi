import type { QuestType } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import {
  childTables,
  expectRecordArray,
  optionalField,
  tableAt,
  tablesIn,
} from "../../data-shapes.js";
import {
  buildQuestTypeIndex,
  firstRequiredItemId,
  scrollTargetOf,
} from "../../extractor-helpers.js";
import { toAnimalId, toCosmeticId, toItemId, toQuestId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { AnimalCosmeticSourceAccumulator } from "../animal-cosmetic-source-accumulator.js";
import type { RecipeAcquisitionContext } from "../recipe-target.js";
import { addRecipeScrollSource } from "../recipe-target.js";
import type { RewardTargets } from "./reward-targets.js";

const collectQuestGroupRewards = (
  quests: Readonly<Record<string, unknown>>,
  questTypeIndex: ReturnType<typeof buildQuestTypeIndex>,
  targets: RewardTargets,
): void => {
  for (const [nativeQuestGroup, questGroup] of childTables(quests)) {
    const addQuestSources = (questId: string, quest: unknown): void => {
      if (questId === "default" || !isRecord(quest)) {
        return;
      }

      const rewards: unknown[] = Array.isArray(quest.rewards) ? quest.rewards : [];
      processQuestRewards(
        rewards,
        { nativeQuestGroup, quest, questId, questType: questTypeIndex.get(toQuestId(questId)) },
        targets,
      );

      const stages = Array.isArray(quest.stages) ? quest.stages : [];
      for (const stage of tablesIn(stages)) {
        const stageRewards = Array.isArray(stage.rewards) ? stage.rewards : [];
        processQuestRewards(
          stageRewards,
          { nativeQuestGroup, quest, questId, questType: questTypeIndex.get(toQuestId(questId)) },
          targets,
        );
      }
    };
    // Registry groups also hold an `order` array, which is no quest.
    for (const [questId, quest] of Object.entries(questGroup)) {
      addQuestSources(questId, quest);
    }
  }
};

const collectQuestRewardSources = (fiddle: ParsedGameData, targets: RewardTargets): void => {
  const quests = tableAt(fiddle, "quests");
  if (!quests) {
    return;
  }

  const questTypeIndex = buildQuestTypeIndex(fiddle);
  collectQuestGroupRewards(quests, questTypeIndex, targets);
};

interface QuestRewardContext {
  readonly nativeQuestGroup: string;
  readonly quest: Readonly<Record<string, unknown>>;
  readonly questId: string;
  readonly questType: QuestType | undefined;
}

const addQuestRewardScroll = (
  reward: Readonly<Record<string, unknown>>,
  { questId, nativeQuestGroup, quest, questType }: QuestRewardContext,
  recipes: RecipeAcquisitionContext,
): void => {
  const scrollTarget = scrollTargetOf(reward);
  if (
    scrollTarget !== undefined &&
    ["fetch_quests", "stillwell_challenges", "story_quests", "tali_challenges"].includes(
      nativeQuestGroup,
    )
  ) {
    if (!questType) {
      throw new Error(`Unable to normalize quest type for "${questId}"`);
    }
    const itemId = firstRequiredItemId(questId, quest);
    const challengeRecipeId = hasText(itemId) ? recipes.recipeIdByItemId.get(itemId) : undefined;
    addRecipeScrollSource(
      scrollTarget,
      {
        questId: toQuestId(questId),
        questType,
        trigger: "completion",
        type: "quest",
        ...(nativeQuestGroup === "fetch_quests" && hasText(itemId)
          ? { requestedItemId: toItemId(itemId) }
          : {}),
        ...(nativeQuestGroup === "tali_challenges" && challengeRecipeId !== undefined
          ? { challengeRecipeId }
          : {}),
      },
      { context: recipes, sourcePath: `${nativeQuestGroup}/${questId}` },
    );
  }
};

const addQuestRewardItemAndCosmetic = (
  reward: Readonly<Record<string, unknown>>,
  questId: string,
  { accumulator, cosmeticAccumulator }: Pick<RewardTargets, "accumulator" | "cosmeticAccumulator">,
): void => {
  const rewardItemId = optionalField(reward, "item", toItemId);
  if (rewardItemId !== undefined) {
    accumulator.add(rewardItemId, {
      questId: toQuestId(questId),
      trigger: "completion",
      type: "quest",
    });
  }

  const playerCosmeticId = optionalField(reward, "player_cosmetic", toCosmeticId);
  if (playerCosmeticId !== undefined) {
    cosmeticAccumulator.add(playerCosmeticId, {
      questId: toQuestId(questId),
      trigger: "completion",
      type: "quest",
    });
  }
};

const addQuestRewardAnimalCosmetic = (
  reward: Readonly<Record<string, unknown>>,
  questId: string,
  animalCosmeticAccumulator: Stateful<AnimalCosmeticSourceAccumulator>,
): void => {
  const animalCosmeticId = optionalField(reward, "animal_cosmetic", toCosmeticId);
  const animalId = optionalField(reward, "animal", toAnimalId);
  if (animalCosmeticId !== undefined && animalId !== undefined) {
    animalCosmeticAccumulator.add(animalId, animalCosmeticId, {
      questId: toQuestId(questId),
      trigger: "completion",
      type: "quest",
    });
  }
};

const collectNestedQuestRewards = (
  reward: Readonly<Record<string, unknown>>,
  questContext: QuestRewardContext,
  targets: RewardTargets,
): void => {
  for (const tier of optionalField(reward, "tiers", expectRecordArray) ?? []) {
    processQuestRewards(
      optionalField(tier, "rewards", expectRecordArray) ?? [],
      questContext,
      targets,
    );
  }
};

const processQuestRewards = (
  rewards: readonly unknown[],
  questContext: QuestRewardContext,
  targets: RewardTargets,
): void => {
  const { animalCosmeticAccumulator, recipes } = targets;
  const { questId } = questContext;
  for (const reward of tablesIn(rewards)) {
    addQuestRewardScroll(reward, questContext, recipes);

    addQuestRewardItemAndCosmetic(reward, questId, targets);

    addQuestRewardAnimalCosmetic(reward, questId, animalCosmeticAccumulator);

    collectNestedQuestRewards(reward, questContext, targets);
  }
};

export { collectQuestRewardSources };
