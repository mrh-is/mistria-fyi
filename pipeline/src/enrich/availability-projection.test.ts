import { describe, expect, it } from "vitest";

import type { AvailabilityCondition } from "#lib/types/acquisition.js";
import type { QuestId } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";

import { availabilityToVisibility, toAvailableVisibility } from "./availability-projection.js";

describe("availabilityToVisibility", () => {
  it.each([
    [{ type: "always" }, { type: "always" }],
    [
      { level: 4, type: "heartLevel", villagerId: "juniper" },
      { level: 4, type: "heartLevel", villagerId: "juniper" },
    ],
    [
      { floor: 40, type: "mineFloor" },
      { floor: 40, type: "mineFloor" },
    ],
    [
      { perkId: "espresso_yourself", type: "perkUnlocked" },
      { perkId: "espresso_yourself", type: "perkUnlocked" },
    ],
    [
      { questId: "repair_the_bridge", state: "available", type: "quest" },
      { questId: "repair_the_bridge", type: "questAvailable" },
    ],
    [
      { questId: "repair_the_bridge", state: "completed", type: "quest" },
      { questId: "repair_the_bridge", type: "questCompleted" },
    ],
    [
      { level: 15, skillId: "woodcrafting", type: "skillLevel" },
      { level: 15, skillId: "woodcrafting", type: "skillLevel" },
    ],
  ] as const)("projects supported leaf %#", (availability, expected) => {
    expect(availabilityToVisibility(availability as AvailabilityCondition)).toStrictEqual(expected);
  });

  it("projects and simplifies nested all and any conditions", () => {
    const condition: AvailabilityCondition = {
      conditions: [
        { type: "always" },
        {
          conditions: [
            { floor: 20, type: "mineFloor" },
            {
              questId: "find_the_magic_key" as QuestId,
              state: "completed",
              type: "quest",
            },
          ],
          type: "any",
        },
      ],
      type: "all",
    };

    expect(availabilityToVisibility(condition)).toStrictEqual({
      conditions: [
        { floor: 20, type: "mineFloor" },
        { questId: "find_the_magic_key", type: "questCompleted" },
      ],
      type: "or",
    });
  });

  it.each([
    { predicate: "native_flag", type: "gamePredicate", value: true },
    { condition: { type: "always" }, type: "not" },
    { seasons: ["spring"], type: "season" },
    { end: 1800, start: 600, type: "time" },
    { type: "weather", weathers: ["sunny"] },
  ] as const)("conservatively reveals unsupported condition %#", (condition) => {
    expect(availabilityToVisibility(condition as AvailabilityCondition)).toStrictEqual({
      type: "always",
    });
  });

  it("conservatively reveals any condition with an unsupported branch", () => {
    expect(
      availabilityToVisibility({
        conditions: [
          { floor: 20, type: "mineFloor" },
          { seasons: ["spring"], type: "season" },
        ],
        type: "any",
      }),
    ).toStrictEqual({ type: "always" });
  });

  it("defaults missing availability to always", () => {
    expect(availabilityToVisibility()).toStrictEqual({ type: "always" });
  });
});

describe("toAvailableVisibility", () => {
  it("recursively converts completed quest gates to available quest gates", () => {
    const condition: VisibilityCondition = {
      conditions: [
        { questId: "repair_the_bridge" as QuestId, type: "questCompleted" },
        {
          conditions: [
            { floor: 20, type: "mineFloor" },
            { questId: "find_the_magic_key" as QuestId, type: "questCompleted" },
          ],
          type: "or",
        },
      ],
      type: "and",
    };

    expect(toAvailableVisibility(condition)).toStrictEqual({
      conditions: [
        { questId: "repair_the_bridge", type: "questAvailable" },
        {
          conditions: [
            { floor: 20, type: "mineFloor" },
            { questId: "find_the_magic_key", type: "questAvailable" },
          ],
          type: "or",
        },
      ],
      type: "and",
    });
  });
});
