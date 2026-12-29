import { describe, expect, it, vi } from "vitest";

import type { trackerData, trackerIndex } from "#lib/data/index.js";
import type { ProgressContext } from "#lib/engine/progress.js";
import { projectQuests } from "#lib/engine/projections/quests.js";
import type { UserProgressionState } from "#lib/engine/visibility/conditions.js";
import { makeCompletedState } from "#lib/test-utils/completed-state.js";
import type { ItemId, QuestId, Season, SkillId } from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";

vi.mock(import("#lib/data/index.js"), () => ({
  trackerData: {
    animals: {},
    categoryVisibility: {},
    items: {
      lilac: {
        sources: [{ availability: { seasons: ["spring"], type: "season" }, type: "forage" }],
      },
    },
    pregnancyQuestByVillager: {},
    quests: {
      story: {
        acquired: { sources: [], startCondition: { itemId: "lilac", type: "itemAcquired" } },
        open: { sources: [] },
        progression: {
          sources: [],
          startCondition: {
            conditions: [
              { level: 2, skillId: "fishing", type: "skillLevel" },
              { floor: 40, type: "mineFloor" },
              { questId: "prerequisite", state: "completed", type: "quest" },
            ],
            type: "all",
          },
        },
        seasonal: { sources: [], startCondition: { seasons: ["summer"], type: "season" } },
      },
    },
  } as unknown as typeof trackerData,
  trackerIndex: {
    memberToCanonicalAlmanacId: new Map([["lilac", "lilac"]]),
  } as unknown as typeof trackerIndex,
}));

const context = (
  season: Season = "spring",
  overrides: Partial<UserProgressionState> = {},
  progress: Partial<ProgressState> = {},
): ProgressContext => ({
  progress: makeCompletedState(progress),
  progressionState: {
    hasUpperFloor: false,
    heartLevels: {},
    isDating: false,
    knownVillagers: new Set(),
    marriedVillager: undefined,
    mineFloor: 0,
    questVisibility: { ["prerequisite" as QuestId]: "unavailable" },
    reachedSeason: "spring",
    renown: 0,
    showSpoilers: false,
    skillLevels: {},
    unlockedPerks: new Set(),
    ...overrides,
  },
  worldState: { season, weather: "calm" },
});

const row = (id: string, ctx: ProgressContext) =>
  projectQuests(ctx).rows.find((quest) => quest.id === id);

describe("quest start availability", () => {
  it("treats a quest without a start condition as unconstrained", () => {
    expect(row("open", context("winter"))?.doable).toBe(true);
  });

  it("uses the quest's own season even without an item source", () => {
    expect(row("seasonal", context())).toMatchObject({
      doable: false,
      doableAnywhere: false,
      shown: true,
    });
    expect(row("seasonal", context("summer"))).toMatchObject({
      doable: true,
      doableAnywhere: true,
    });
    expect(row("seasonal", context("winter"))?.doable).toBe(false);
  });

  it("requires all recorded progression gates", () => {
    const unlocked = {
      mineFloor: 40,
      questVisibility: { ["prerequisite" as QuestId]: "completed" as const },
      skillLevels: { ["fishing" as SkillId]: 2 },
    };

    expect(row("progression", context())?.doable).toBe(false);
    expect(row("progression", context("spring", unlocked))?.doable).toBe(true);
    expect(row("progression", context("spring", { ...unlocked, mineFloor: 39 }))?.doable).toBe(
      false,
    );
    expect(
      row(
        "progression",
        context("spring", { ...unlocked, skillLevels: { ["fishing" as SkillId]: 1 } }),
      )?.doable,
    ).toBe(false);
    expect(
      row(
        "progression",
        context("spring", {
          ...unlocked,
          questVisibility: { ["prerequisite" as QuestId]: "available" },
        }),
      )?.doable,
    ).toBe(false);
  });

  it("uses recorded acquisition history independently of today's sources", () => {
    const holding = context("summer", {}, { almanac: new Set(["lilac" as ItemId]) });

    expect(row("acquired", context())?.doable).toBe(false);
    expect(row("acquired", holding)?.doable).toBe(true);
  });

  it("does not reapply a posting season to an obtained or completed quest", () => {
    expect(
      row(
        "seasonal",
        context("winter", {}, { questStates: { ["seasonal" as QuestId]: "obtained" } }),
      )?.doable,
    ).toBe(true);
    expect(
      row(
        "seasonal",
        context("winter", {}, { questStates: { ["seasonal" as QuestId]: "completed" } }),
      ),
    ).toMatchObject({ completed: true, doable: false, shown: true });
  });
});
