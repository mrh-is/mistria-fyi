import { describe, expect, it } from "vitest";

import { gameDateAt } from "./game-calendar.js";

describe("gameDateAt", () => {
  // Raw `gamedata.date` values, so a wrong day length can't cancel out.
  it.each([
    ["the first morning", 0, { day: 1, season: "spring", year: 1 }],
    ["the last second of day 1", 86_399, { day: 1, season: "spring", year: 1 }],
    ["a new farm's first autosave", 86_400, { day: 2, season: "spring", year: 1 }],
    ["the last day of spring", 2_332_800, { day: 28, season: "spring", year: 1 }],
    ["the first day of summer", 2_419_200, { day: 1, season: "summer", year: 1 }],
    ["the first day of year two", 9_676_800, { day: 1, season: "spring", year: 2 }],
    ["a late v1.0.9 save", 43_891_200, { day: 5, season: "fall", year: 5 }],
  ] as const)("reads %s", (_name, seconds, date) => {
    expect(gameDateAt(seconds)).toStrictEqual(date);
  });
});
