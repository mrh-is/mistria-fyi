import { describe, expect, it } from "vitest";

import type { RequirementContext, RequirementExpression } from "../parse/requirements.js";
import { projectRequirementExpressionToAvailability } from "./requirement-projector.js";

const context: RequirementContext = {
  cutsceneMap: {
    available_scene: { phase: "available", questId: "meet_the_vendors" as never },
    completed_scene: { phase: "completed", questId: "repair_the_inn" as never },
  },
  namedRequirements: {},
  primitivePredicates: new Set(),
};

const sourceLocation = {
  entityId: "town_store/copper_sword",
  fieldPath: "requirements",
  sourcePath: "stores.toml",
};

const project = (expression: RequirementExpression) =>
  projectRequirementExpressionToAvailability(expression, context, sourceLocation);

describe("projectRequirementExpressionToAvailability: boolean composition & calendars", () => {
  it("handles empty conjunctions and disjunctions without fabricating nonempty arrays", () => {
    expect(project({ all: [] })).toStrictEqual({ type: "always" });
    expect(project({ any: [] })).toStrictEqual({ condition: { type: "always" }, type: "not" });
  });

  it("preserves mixed sibling requirements as an all condition", () => {
    expect(
      project({
        all: [
          { predicate: "has_perk", value: "steady_supplies" },
          { predicate: "is_season", value: "spring" },
        ],
      }),
    ).toStrictEqual({
      conditions: [
        { perkId: "steady_supplies", type: "perkUnlocked" },
        { seasons: ["spring"], type: "season" },
      ],
      type: "all",
    });
  });

  it("preserves or branches as any conditions", () => {
    expect(
      project({
        any: [
          { predicate: "is_season", value: "spring" },
          { predicate: "is_season", value: "summer" },
        ],
      }),
    ).toStrictEqual({
      conditions: [
        { seasons: ["spring"], type: "season" },
        { seasons: ["summer"], type: "season" },
      ],
      type: "any",
    });
  });

  it("preserves inverted requirements as not conditions", () => {
    expect(project({ not: { predicate: "has_perk", value: "steady_supplies" } })).toStrictEqual({
      condition: { perkId: "steady_supplies", type: "perkUnlocked" },
      type: "not",
    });
  });

  it("simplifies a four-season requirement to always", () => {
    expect(
      project({
        predicate: "is_season",
        value: ["spring", "summer", "fall", "winter"],
      }),
    ).toStrictEqual({ type: "always" });
  });
});

describe("projectRequirementExpressionToAvailability: typed progression gates", () => {
  it("maps weather and time predicates to typed leaves", () => {
    expect(
      project({
        all: [
          { predicate: "is_weather", value: ["inclement", "heavy_inclement"] },
          { predicate: "in_time_range", value: [18, 26] },
        ],
      }),
    ).toStrictEqual({
      conditions: [
        { type: "weather", weathers: ["inclement", "heavy_inclement"] },
        { end: 26, start: 18, type: "time" },
      ],
      type: "all",
    });
  });

  it("maps mine floor and perk predicates to typed leaves", () => {
    expect(
      project({
        all: [
          { predicate: "reached_mines_level", value: 60 },
          { predicate: "has_perk", value: "deep_delver" },
        ],
      }),
    ).toStrictEqual({
      conditions: [
        { floor: 60, type: "mineFloor" },
        { perkId: "deep_delver", type: "perkUnlocked" },
      ],
      type: "all",
    });
  });

  it("maps completed quests and cutscene phases to quest conditions", () => {
    expect(
      project({
        all: [
          { predicate: "completed_quest", value: "repair_the_general_store" },
          { predicate: "seen_cutscene", value: "available_scene" },
          { predicate: "seen_cutscene", value: "completed_scene" },
        ],
      }),
    ).toStrictEqual({
      conditions: [
        { questId: "repair_the_general_store", state: "completed", type: "quest" },
        { questId: "meet_the_vendors", state: "available", type: "quest" },
        { questId: "repair_the_inn", state: "completed", type: "quest" },
      ],
      type: "all",
    });
  });

  it("maps skill and heart-level records as conjunctions", () => {
    expect(
      project({
        all: [
          { predicate: "reached_skill_level", value: { cooking: 20, fishing: 10 } },
          { predicate: "reached_heart_level", value: { celine: 4, march: 6 } },
        ],
      }),
    ).toStrictEqual({
      conditions: [
        {
          level: 20,
          skillId: "cooking",
          type: "skillLevel",
        },
        {
          level: 10,
          skillId: "fishing",
          type: "skillLevel",
        },
        {
          level: 4,
          type: "heartLevel",
          villagerId: "celine",
        },
        {
          level: 6,
          type: "heartLevel",
          villagerId: "march",
        },
      ],
      type: "all",
    });
  });

  it("maps reached_date with season string to reachedSeason", () => {
    expect(project({ predicate: "reached_date", value: "summer" })).toStrictEqual({
      season: "summer",
      type: "reachedSeason",
    });
  });
});

describe("projectRequirementExpressionToAvailability: dates, world facts, & cutscenes", () => {
  it("preserves reached_date with day granularity as an unknown gate", () => {
    expect(
      project({
        predicate: "reached_date",
        value: { day: 28, exact: true, season: "summer", year: 2 },
      }),
    ).toStrictEqual({
      predicate: "reached_date",
      type: "gamePredicate",
      value: { day: 28, exact: true, season: "summer", year: 2 },
    });
  });

  it("maps has_upper_floor to hasUpperFloor", () => {
    expect(project({ predicate: "has_upper_floor", value: true })).toStrictEqual({
      type: "hasUpperFloor",
    });
  });

  it("maps is_dating_someone to isDating", () => {
    expect(project({ predicate: "is_dating_someone", value: true })).toStrictEqual({
      type: "isDating",
    });
  });

  it("maps unlocked_animal to repair_haydens_barn quest", () => {
    expect(project({ predicate: "unlocked_animal", value: "duck" })).toStrictEqual({
      questId: "repair_haydens_barn",
      state: "completed",
      type: "quest",
    });
  });

  it("maps seen_cutscene elsie_dating_tutorial to isDating", () => {
    expect(project({ predicate: "seen_cutscene", value: "elsie_dating_tutorial" })).toStrictEqual({
      type: "isDating",
    });
  });

  it("falls back to reviewed cutscene overrides absent from the extracted map", () => {
    expect(
      project({ predicate: "seen_cutscene", value: "destroy_vines_eastern_road" }),
    ).toStrictEqual({
      questId: "breaking_the_fire_seal",
      state: "completed",
      type: "quest",
    });
  });
});

const arraysWithNonJsonFields = (sparse: unknown[]) => {
  sparse.length = 1;
  const symbolArray: unknown[] = ["calm"];
  Object.defineProperty(symbolArray, Symbol("weather"), { enumerable: true, value: true });
  const extraArray: unknown[] = ["calm"];
  return { extraArray, symbolArray };
};

const nonJsonRequirementFixtures = () => {
  const sparse: unknown[] = [];
  const { symbolArray, extraArray } = arraysWithNonJsonFields(sparse);
  Object.defineProperty(extraArray, "label", { enumerable: true, value: "market" });
  const symbolLevelRecord: Record<string, unknown> = { cooking: 20 };
  Object.defineProperty(symbolLevelRecord, Symbol("level"), { enumerable: true, value: true });
  const extraRange: unknown[] = [18, 26];
  Object.defineProperty(extraRange, "label", { enumerable: true, value: "market" });
  return { extraArray, extraRange, sparse, symbolArray, symbolLevelRecord };
};

describe("projectRequirementExpressionToAvailability: JSON diagnostics", () => {
  it("preserves unknown nested predicates as JSON-safe game predicates", () => {
    expect(
      project({
        predicate: "future_gate",
        value: { alternatives: [{ flags: ["alpha", false] }], minimum: 3 },
      }),
    ).toStrictEqual({
      predicate: "future_gate",
      type: "gamePredicate",
      value: { alternatives: [{ flags: ["alpha", false] }], minimum: 3 },
    });
  });

  it("rejects invalid game-predicate values with source field-path provenance", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    for (const value of [undefined, () => {}, Symbol("gate"), Number.POSITIVE_INFINITY, cyclic]) {
      expect(() => project({ predicate: "future_gate", value })).toThrow(
        "town_store/copper_sword.requirements.future_gate",
      );
    }
  });

  it("includes nested field and source-file provenance in JSON diagnostics", () => {
    expect(() =>
      project({
        predicate: "future_gate",
        value: { nested: [undefined] },
      }),
    ).toThrow("town_store/copper_sword.requirements.future_gate.nested[0] in stores.toml");
  });

  it.each(["reached_skill_level", "reached_heart_level"])(
    "preserves null %s payloads and diagnoses undefined payloads",
    (predicate) => {
      expect(project({ predicate, value: null })).toStrictEqual({
        predicate,
        type: "gamePredicate",
        value: null,
      });
      expect(() => project({ predicate, value: undefined })).toThrow(
        `town_store/copper_sword.requirements.${predicate} in stores.toml`,
      );
    },
  );

  it.each([
    ["is_season", ["spring", "spring", "summer", "fall"]],
    ["is_season", ["spring", "monsoon"]],
    ["is_weather", ["inclement", "sandstorm"]],
  ])("preserves invalid or non-unique %s members as game predicates", (predicate, value) => {
    expect(project({ predicate, value })).toStrictEqual({
      predicate,
      type: "gamePredicate",
      value,
    });
  });

  it("rejects non-JSON array and record structures without discarding their data", () => {
    const { sparse, symbolArray, extraArray, symbolLevelRecord, extraRange } =
      nonJsonRequirementFixtures();

    expect(() => project({ predicate: "future_gate", value: sparse })).toThrow(
      "town_store/copper_sword.requirements.future_gate[0] in stores.toml",
    );
    expect(() => project({ predicate: "future_gate", value: symbolArray })).toThrow(
      "town_store/copper_sword.requirements.future_gate in stores.toml",
    );
    expect(() => project({ predicate: "future_gate", value: extraArray })).toThrow(
      "town_store/copper_sword.requirements.future_gate in stores.toml",
    );
    expect(() => project({ predicate: "reached_skill_level", value: symbolLevelRecord })).toThrow(
      "town_store/copper_sword.requirements.reached_skill_level in stores.toml",
    );
    expect(() => project({ predicate: "in_time_range", value: extraRange })).toThrow(
      "town_store/copper_sword.requirements.in_time_range in stores.toml",
    );
  });
});
