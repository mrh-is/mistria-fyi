import { describe, expect, it } from "vitest";

import type { QuestId, TrackerData } from "#lib/types/tracker-data.js";

import { makeFiddle } from "../test-helpers.js";
import { assignQuestRequirements } from "./quest-requirements.js";

const questRegistry = (): TrackerData["quests"] =>
  ({
    cooking: {},
    crown: {},
    fetch: {},
    heart: {},
    mission: {},
    story: { example: { sources: [] } },
  }) as TrackerData["quests"];

describe("quest requirements: start routes", () => {
  it("projects acquired-item history & every member of a completed-quest array", () => {
    const quests = questRegistry();
    assignQuestRequirements(
      makeFiddle({
        quests: {
          request_board: {
            example: {
              requirements: { acquired_item: "lilac", completed_quest: ["first", "second"] },
            },
          },
          story_quests: { example: {} },
        },
      }),
      quests,
      {},
    );

    expect(quests.story["example" as QuestId].startCondition).toStrictEqual({
      conditions: [
        { itemId: "lilac", type: "itemAcquired" },
        { questId: "first", state: "completed", type: "quest" },
        { questId: "second", state: "completed", type: "quest" },
      ],
      type: "all",
    });
  });

  it("keeps alternative start routes & ignores stage objectives", () => {
    const quests = questRegistry();
    assignQuestRequirements(
      makeFiddle({
        letters: {
          invitation: {
            quest_to_start: "example",
            requirements: { completed_quest: "repair_the_bridge" },
          },
        },
        quests: {
          request_board: {
            example: { requirements: { is_season: "summer", reached_skill_level: { fishing: 2 } } },
          },
          story_quests: { example: { stages: [{ requirements: { has_item: { trout: 3 } } }, {}] } },
        },
      }),
      quests,
      {},
    );

    expect(quests.story["example" as QuestId]).toStrictEqual({
      sources: [],
      startCondition: {
        conditions: [
          {
            conditions: [
              { seasons: ["summer"], type: "season" },
              { level: 2, skillId: "fishing", type: "skillLevel" },
            ],
            type: "all",
          },
          { questId: "repair_the_bridge", state: "completed", type: "quest" },
        ],
        type: "any",
      },
    });
  });

  it("preserves delays & exact dates alongside evaluable progression and seasonal gates", () => {
    const quests = questRegistry();
    assignQuestRequirements(
      makeFiddle({
        cutscenes: {
          invitation: {
            quest_to_start: ["example"],
            requirements: {
              completed_quest: { days_after: 3, quest: "prerequisite" },
              reached_date: { day: 7, exact: true, season: "fall" },
              reached_mines_level: 40,
            },
          },
        },
        quests: { story_quests: { example: {} } },
      }),
      quests,
      {},
    );

    expect(quests.story["example" as QuestId].startCondition).toStrictEqual({
      conditions: [
        { questId: "prerequisite", state: "completed", type: "quest" },
        {
          predicate: "completed_quest",
          type: "gamePredicate",
          value: { days_after: 3, quest: "prerequisite" },
        },
        { seasons: ["fall"], type: "season" },
        {
          predicate: "reached_date",
          type: "gamePredicate",
          value: { day: 7, exact: true, season: "fall" },
        },
        { floor: 40, type: "mineFloor" },
      ],
      type: "all",
    });
  });
});

describe("quest requirements: setup scenes & named gates", () => {
  it("follows a setup scene's gates instead of making the quest require itself", () => {
    const quests = questRegistry();
    assignQuestRequirements(
      makeFiddle({
        cutscenes: {
          invitation: { quest_to_start: "example", requirements: { seen_cutscene: "setup" } },
          setup: { requirements: { reached_mines_level: 20 } },
        },
        quests: { story_quests: { example: {} } },
      }),
      quests,
      { setup: { phase: "available", questId: "example" as QuestId } },
    );

    expect(quests.story["example" as QuestId].startCondition).toStrictEqual({
      floor: 20,
      type: "mineFloor",
    });
  });

  it("retains nested alternatives, negations, named gates & untracked game facts", () => {
    const quests = questRegistry();
    assignQuestRequirements(
      makeFiddle({
        quests: {
          request_board: {
            example: {
              requirements: {
                or: [{ mine_access: true }, { earned_gold: 100, invert: { is_season: "winter" } }],
              },
            },
          },
          story_quests: { example: {} },
        },
        requirements: { mine_access: { reached_mines_level: 20 } },
      }),
      quests,
      {},
    );

    expect(quests.story["example" as QuestId].startCondition).toStrictEqual({
      conditions: [
        { floor: 20, type: "mineFloor" },
        {
          conditions: [
            { predicate: "earned_gold", type: "gamePredicate", value: 100 },
            { condition: { seasons: ["winter"], type: "season" }, type: "not" },
          ],
          type: "all",
        },
      ],
      type: "any",
    });
  });

  it("omits the start condition when nothing gates the quest", () => {
    const quests = questRegistry();
    assignQuestRequirements(
      makeFiddle({
        letters: { invitation: { quest_to_start: "example" } },
        quests: {
          story_quests: { example: { stages: [{ requirements: { has_item: "trout" } }] } },
        },
      }),
      quests,
      {},
    );

    expect(quests.story["example" as QuestId]).toStrictEqual({ sources: [] });
  });
});

const startGateForLocation = (where: string, requirements: { future_predicate: boolean }) =>
  where === "named" ? { future_gate: true } : requirements;

const namedGateDefinitions = (where: string, requirements: { future_predicate: boolean }) =>
  where === "named" ? { future_gate: requirements, future_predicate: {} } : {};

describe("quest requirements: unsupported & impossible gates", () => {
  it.each(["start", "named"])("rejects an unreviewed %s predicate with its source", (where) => {
    const quests = questRegistry();
    const requirements = { future_predicate: true };
    const fiddle = makeFiddle({
      quests: {
        request_board: {
          example: { requirements: startGateForLocation(where, requirements) },
        },
        story_quests: { example: {} },
      },
      requirements: namedGateDefinitions(where, requirements),
    });

    expect(() => {
      assignQuestRequirements(fiddle, quests, {});
    }).toThrow(/Unrecognized quest requirement "future_predicate".*quests/u);
  });

  it("rejects a stage-only predicate used as a start gate", () => {
    const fiddle = makeFiddle({
      quests: {
        request_board: { example: { requirements: { has_item: "trout" } } },
        story_quests: { example: {} },
      },
    });

    expect(() => {
      assignQuestRequirements(fiddle, questRegistry(), {});
    }).toThrow(/Unrecognized quest requirement "has_item"/u);
  });

  it("drops a start route that can never fire", () => {
    const quests = questRegistry();
    assignQuestRequirements(
      makeFiddle({
        letters: {
          blocked: { quest_to_start: "example", requirements: { or: [] } },
          open: { quest_to_start: "example", requirements: { reached_mines_level: 20 } },
        },
        quests: { story_quests: { example: {} } },
      }),
      quests,
      {},
    );

    expect(quests.story["example" as QuestId].startCondition).toStrictEqual({
      floor: 20,
      type: "mineFloor",
    });
  });
});
