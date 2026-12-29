import { describe, expect, it } from "vitest";

import type { QuestId, RecipeId } from "#lib/types/tracker-data.js";

import { findRecipesForQuest, recipeDisplayNames } from "./quest-rewards.js";

const ONE_REWARD_QUEST = "bell_berry_bakewell_tart_challenge" as QuestId;
const ONE_REWARD_RECIPE = "kitchen_herb_planter" as RecipeId;
const MULTIPLE_REWARD_QUEST = "apiaries_and_terrariums" as QuestId;
const MULTIPLE_REWARD_RECIPES = ["apiary", "terrarium"] as RecipeId[];

describe("findRecipesForQuest", () => {
  it("includes default recipes at the station opened by the quest", () => {
    expect(findRecipesForQuest("find_the_magic_key" as QuestId)).toContain("sword_dragon_forged");
  });

  it("returns recipe IDs for a quest that awards one recipe", () => {
    expect(findRecipesForQuest(ONE_REWARD_QUEST)).toStrictEqual([ONE_REWARD_RECIPE]);
  });

  it("returns all recipe IDs for a quest that awards multiple recipes", () => {
    expect(findRecipesForQuest(MULTIPLE_REWARD_QUEST)).toStrictEqual(MULTIPLE_REWARD_RECIPES);
  });

  it("returns an empty array for a quest that awards no recipes", () => {
    const noRewardQuestId = "this_quest_id_does_not_exist" as QuestId;

    expect(findRecipesForQuest(noRewardQuestId)).toStrictEqual([]);
  });

  it("matches only by questId, not questType", () => {
    expect(findRecipesForQuest(ONE_REWARD_QUEST)).toStrictEqual([ONE_REWARD_RECIPE]);
    expect(findRecipesForQuest(MULTIPLE_REWARD_QUEST)).toStrictEqual(MULTIPLE_REWARD_RECIPES);
  });
});

describe("recipeDisplayNames", () => {
  it("returns the first presentation name for each recipe", () => {
    expect(recipeDisplayNames([ONE_REWARD_RECIPE], "en")).toStrictEqual(["Herb Planter"]);
  });

  it("deduplicates presentation names", () => {
    expect(recipeDisplayNames([ONE_REWARD_RECIPE, ONE_REWARD_RECIPE], "en")).toStrictEqual([
      "Herb Planter",
    ]);
  });

  it("returns empty array for empty input", () => {
    expect(recipeDisplayNames([], "en")).toStrictEqual([]);
  });
});
