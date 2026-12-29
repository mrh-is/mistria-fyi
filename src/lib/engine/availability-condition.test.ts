import { describe, expect, it } from "vitest";

import type {
  AvailabilityCondition,
  DateId,
  ItemId,
  PerkId,
  QuestId,
  SkillId,
  VillagerId,
} from "#lib/types/tracker-data.js";

import {
  evaluateAvailabilityCondition,
  hasSelectiveSeasonCondition,
  simplifyAvailabilityCondition,
} from "./availability-condition.js";

const summer = { season: "summer" as const, weather: "calm" as const };

describe("evaluateAvailabilityCondition: world state & predicates", () => {
  it("evaluates acquisition history & renown", () => {
    const itemId = "lilac" as ItemId;
    const acquired: AvailabilityCondition = { itemId, type: "itemAcquired" };

    expect(evaluateAvailabilityCondition(acquired, {})).toBe("unknown");

    const context = { acquiredItems: new Map([[itemId, true]]), renown: 40 };

    expect(evaluateAvailabilityCondition(acquired, context)).toBe(true);
    expect(
      evaluateAvailabilityCondition(acquired, { acquiredItems: new Map([[itemId, false]]) }),
    ).toBe(false);
    expect(evaluateAvailabilityCondition({ level: 40, type: "renownLevel" }, context)).toBe(true);
    expect(evaluateAvailabilityCondition({ level: 41, type: "renownLevel" }, context)).toBe(false);
  });

  it("keeps a quest-start cutscene gate met after that quest completes", () => {
    const questId = "main_quest" as QuestId;
    const condition: AvailabilityCondition = { questId, state: "available", type: "quest" };

    expect(
      evaluateAvailabilityCondition(condition, { questStates: new Map([[questId, "completed"]]) }),
    ).toBe(true);
    expect(
      evaluateAvailabilityCondition(condition, {
        questStates: new Map([[questId, "unavailable"]]),
      }),
    ).toBe(false);
  });

  it("evaluates always as true", () => {
    expect(evaluateAvailabilityCondition({ type: "always" }, {})).toBe(true);
  });

  it("evaluates supported leaves from supplied world state", () => {
    const condition: AvailabilityCondition = {
      conditions: [
        { seasons: ["summer"], type: "season" },
        { type: "weather", weathers: ["calm"] },
        { end: 1800, start: 600, type: "time" },
        { floor: 20, type: "mineFloor" },
        { perkId: "green_thumb" as PerkId, type: "perkUnlocked" },
        { questId: "main_quest" as QuestId, state: "completed", type: "quest" },
        { level: 10, skillId: "farming" as SkillId, type: "skillLevel" },
        { level: 4, type: "heartLevel", villagerId: "adeline" as VillagerId },
      ],
      type: "all",
    };

    expect(
      evaluateAvailabilityCondition(condition, {
        ...summer,
        heartLevels: new Map([["adeline" as VillagerId, 4]]),
        mineFloor: 20,
        questStates: new Map([["main_quest" as QuestId, "completed"]]),
        skillLevels: new Map([["farming" as SkillId, 10]]),
        time: 1200,
        unlockedPerks: new Set(["green_thumb" as PerkId]),
      }),
    ).toBe(true);
  });

  it("preserves nested all, any, and not logic", () => {
    const condition: AvailabilityCondition = {
      conditions: [
        { seasons: ["summer"], type: "season" },
        {
          conditions: [
            { seasons: ["spring"], type: "season" },
            { condition: { type: "weather", weathers: ["inclement"] }, type: "not" },
          ],
          type: "any",
        },
      ],
      type: "all",
    };

    expect(evaluateAvailabilityCondition(condition, summer)).toBe(true);
  });

  it("uses Kleene logic for unknown predicates", () => {
    const unknown: AvailabilityCondition = {
      predicate: "unmodeled_requirement",
      type: "gamePredicate",
      value: { flags: ["x"] },
    };

    expect(evaluateAvailabilityCondition(unknown, {})).toBe("unknown");
    expect(
      evaluateAvailabilityCondition({ conditions: [{ type: "always" }, unknown], type: "all" }, {}),
    ).toBe("unknown");
    expect(
      evaluateAvailabilityCondition({ conditions: [{ type: "always" }, unknown], type: "any" }, {}),
    ).toBe(true);
    expect(
      evaluateAvailabilityCondition(
        {
          conditions: [{ condition: { type: "always" }, type: "not" }, unknown],
          type: "any",
        },
        {},
      ),
    ).toBe("unknown");
  });
});

describe("evaluateAvailabilityCondition: dates & progression gates", () => {
  it("leaves a date-unlock window unknown, since no world state tracks dates", () => {
    const window: AvailabilityCondition = {
      conditions: [
        { type: "dateUnlocked" },
        { condition: { dateId: "park" as DateId, type: "dateUnlocked" }, type: "not" },
      ],
      type: "all",
    };

    expect(evaluateAvailabilityCondition(window, {})).toBe("unknown");
  });

  it("evaluates reached-season, upper-floor, & dating gates from supplied progress", () => {
    const reachedSummer: AvailabilityCondition = { season: "summer", type: "reachedSeason" };

    expect(evaluateAvailabilityCondition(reachedSummer, {})).toBe("unknown");
    expect(evaluateAvailabilityCondition(reachedSummer, { reachedSeason: "spring" })).toBe(false);
    expect(evaluateAvailabilityCondition(reachedSummer, { reachedSeason: "summer" })).toBe(true);
    expect(evaluateAvailabilityCondition(reachedSummer, { reachedSeason: "winter" })).toBe(true);

    for (const type of ["hasUpperFloor", "isDating"] as const) {
      expect(evaluateAvailabilityCondition({ type }, {})).toBe("unknown");
      expect(evaluateAvailabilityCondition({ type }, { [type]: false })).toBe(false);
      expect(evaluateAvailabilityCondition({ type }, { [type]: true })).toBe(true);
    }
  });

  it("treats an unavailable quest as an unmet quest gate", () => {
    expect(
      evaluateAvailabilityCondition(
        { questId: "main_quest" as QuestId, state: "completed", type: "quest" },
        { questStates: new Map([["main_quest" as QuestId, "unavailable"]]) },
      ),
    ).toBe(false);
  });

  it("returns unknown when a supplied quest-state map lacks the quest", () => {
    expect(
      evaluateAvailabilityCondition(
        { questId: "main_quest" as QuestId, state: "completed", type: "quest" },
        { questStates: new Map() },
      ),
    ).toBe("unknown");
  });
});

describe(simplifyAvailabilityCondition, () => {
  it("removes tautologies and flattens nested Boolean nodes", () => {
    const condition: AvailabilityCondition = {
      conditions: [
        { type: "always" },
        {
          conditions: [{ type: "always" }, { seasons: ["summer"], type: "season" }],
          type: "all",
        },
      ],
      type: "all",
    };

    expect(simplifyAvailabilityCondition(condition)).toStrictEqual({
      seasons: ["summer"],
      type: "season",
    });
  });

  it("simplifies an any branch containing always", () => {
    expect(
      simplifyAvailabilityCondition({
        conditions: [{ type: "always" }, { seasons: ["summer"], type: "season" }],
        type: "any",
      }),
    ).toBeUndefined();
  });

  it("keeps the negation of an unrestricted condition as never", () => {
    const simplified = simplifyAvailabilityCondition({
      condition: {
        conditions: [{ type: "always" }, { seasons: ["summer"], type: "season" }],
        type: "any",
      },
      type: "not",
    });

    expect(simplified).toStrictEqual({ condition: { type: "always" }, type: "not" });
    expect(evaluateAvailabilityCondition(simplified, {})).toBe(false);
  });

  it("preserves missing-season evaluation when simplifying a year-round season", () => {
    const condition: AvailabilityCondition = {
      seasons: ["spring", "summer", "fall", "winter"],
      type: "season",
    };

    expect(evaluateAvailabilityCondition(condition, {})).toBe("unknown");
    expect(evaluateAvailabilityCondition(simplifyAvailabilityCondition(condition), {})).toBe(
      "unknown",
    );
  });
});

describe(hasSelectiveSeasonCondition, () => {
  it("ignores selective seasons in a branch simplified to always", () => {
    expect(
      hasSelectiveSeasonCondition({
        condition: {
          conditions: [{ type: "always" }, { seasons: ["summer"], type: "season" }],
          type: "any",
        },
        type: "not",
      }),
    ).toBe(false);
  });

  it("finds a selective season through a not node", () => {
    expect(
      hasSelectiveSeasonCondition({
        condition: { seasons: ["winter"], type: "season" },
        type: "not",
      }),
    ).toBe(true);
  });

  it("does not treat a year-round season as selective", () => {
    expect(
      hasSelectiveSeasonCondition({
        seasons: ["spring", "summer", "fall", "winter"],
        type: "season",
      }),
    ).toBe(false);
  });
});
