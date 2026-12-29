import { describe, expect, it } from "vitest";

import type { MergeCounts } from "#lib/types/user-progress.js";

import {
  SEASON_ORDER,
  emptyMergeCounts,
  nextQuestState,
  questStateRank,
  seasonFromOrdinal,
  seasonOrdinal,
} from "./domain-primitives.js";

describe("seasons", () => {
  it("orders seasons chronologically", () => {
    expect(SEASON_ORDER).toStrictEqual(["spring", "summer", "fall", "winter"]);
  });

  it("round-trips ordinals", () => {
    for (const season of SEASON_ORDER) {
      expect(seasonFromOrdinal(seasonOrdinal(season))).toBe(season);
    }

    expect(seasonOrdinal("fall")).toBe(2);
  });
});

describe("quest states", () => {
  it("cycles none, obtained, completed, none", () => {
    expect(nextQuestState("none")).toBe("obtained");
    expect(nextQuestState("obtained")).toBe("completed");
    expect(nextQuestState("completed")).toBe("none");
  });

  it("ranks states by progress", () => {
    expect(questStateRank("none")).toBeLessThan(questStateRank("obtained"));
    expect(questStateRank("obtained")).toBeLessThan(questStateRank("completed"));
  });
});

describe("emptyMergeCounts", () => {
  it("zeroes every counter and returns a fresh object", () => {
    const counts: MergeCounts = emptyMergeCounts();

    expect(Object.keys(counts)).toHaveLength(21);
    expect(Object.values(counts).every((count) => count === 0)).toBe(true);
    expect(emptyMergeCounts()).not.toBe(counts);
  });
});
