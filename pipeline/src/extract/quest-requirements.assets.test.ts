import { describe, expect, it } from "vitest";

import type { QuestId } from "#lib/types/tracker-data.js";

import { parseFiddle } from "../parse/parse-fiddle.js";
import { requireGameAssetsDir, stubLocalizer } from "../test-helpers.js";
import { buildCutsceneQuestMap } from "./cutscene-quest-map.js";
import { assignQuestRequirements } from "./quest-requirements.js";
import { extractQuests } from "./quests.js";
import { extractRecipes } from "./recipes.js";

describe("quest requirements — real assets", () => {
  it("records every quest's start gates separately from its stages", () => {
    const fiddle = parseFiddle(requireGameAssetsDir()).data;
    const { recipeIdByItemId } = extractRecipes(fiddle, undefined);
    const { quests } = extractQuests(fiddle, stubLocalizer(), recipeIdByItemId);
    assignQuestRequirements(fiddle, quests, buildCutsceneQuestMap(fiddle));
    const all = Object.values(quests).flatMap((group) => Object.values(group));

    expect(all.length).toBeGreaterThan(200);

    // Unconstrained starts are omitted, so the stored conditions never contain a bare "always".
    for (const quest of all) {
      expect(quest.startCondition?.type).not.toBe("always");
    }

    expect(quests.fetch["request_for_berries" as QuestId].startCondition).toStrictEqual({
      seasons: ["spring"],
      type: "season",
    });
    expect(quests.fetch["request_for_catfish" as QuestId].startCondition).toStrictEqual({
      conditions: [
        { level: 2, skillId: "fishing", type: "skillLevel" },
        { seasons: ["spring"], type: "season" },
      ],
      type: "all",
    });

    const mill = quests.story["repair_the_mill" as QuestId].startCondition;

    expect(mill?.type).toBe("all");

    if (mill?.type !== "all") {
      throw new Error("Missing mill start gates");
    }

    expect(mill.conditions).toContainEqual({
      questId: "replenishing_mistrias_food_reserves_1",
      state: "completed",
      type: "quest",
    });
    expect(quests.story["find_the_weathervane" as QuestId].startCondition).toBeDefined();
  });
});
