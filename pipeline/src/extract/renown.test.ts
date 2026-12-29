import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeFiddle as makeFiddleBase, stubLocalizer } from "../test-helpers.js";
import { extractTownRanks as extractLocalizedTownRanks, extractRenownRewards } from "./renown.js";

const rankRequiresPoints = (_value: unknown, index: number) => {
  if (index === 1) {
    return { cosmetic: "head_adventurer_hood" };
  }
  if (index === 99) {
    return { item: "essence_stone_large" };
  }
  return { purse: 100 };
};

const crownsWithReward = (
  reward:
    | { cosmetic: number; item?: undefined; purse?: undefined }
    | { cosmetic?: undefined; item: string; purse: number }
    | { cosmetic?: undefined; item: string; purse?: undefined }
    | { cosmetic?: undefined; item?: undefined; purse: string }
    | { cosmetic?: undefined; item?: undefined; purse?: undefined }
    | undefined,
) => (reward === undefined ? [{ purse: 100 }] : [{ purse: 100 }, reward]);

describe(extractRenownRewards, () => {
  it("extracts each level from 1 through the cap, preserving every reward type", () => {
    const rewards = Array.from({ length: 100 }, rankRequiresPoints);
    const result = extractRenownRewards(makeFiddleBase({ renown: { rewards } }), 100);

    expect(result).toHaveLength(100);
    expect(result[0]).toStrictEqual({ amount: 100, type: "money" });
    expect(result[1]).toStrictEqual({ cosmeticId: "head_adventurer_hood", type: "cosmetic" });
    expect(result[99]).toStrictEqual({ itemId: "essence_stone_large", type: "item" });
  });

  it.each([
    undefined,
    {},
    { purse: "100" },
    { item: "" },
    { cosmetic: 1 },
    {
      item: "essence_stone_large",
      purse: 100,
    },
  ])("rejects an unreadable reward at its level (%j)", (reward) => {
    const rewards = crownsWithReward(reward);

    expect(() => extractRenownRewards(makeFiddleBase({ renown: { rewards } }), 2)).toThrow(
      /renown reward at level 2/iu,
    );
  });
});

const extractTownRanks = (fiddle: ReturnType<typeof makeFiddleBase>) => {
  const { localeNames, townRanks } = extractLocalizedTownRanks(fiddle, stubLocalizer());
  return townRanks.map(({ levels }, index) => ({ levels, name: localeNames.en[index.toString()] }));
};

const makeFiddle = (overrides: Record<string, unknown> = {}) =>
  makeFiddleBase({
    renown: {
      levels_per_rank: 10,
      ranks: [],
    },
    ...overrides,
  });

describe("extractTownRanks", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
  });

  it("returns empty array when renown data is absent", () => {
    const fiddle = makeFiddleBase({});

    expect(extractTownRanks(fiddle)).toStrictEqual([]);
  });

  it("extracts ranks with level ranges", () => {
    const fiddle = makeFiddle({
      renown: {
        levels_per_rank: 10,
        ranks: [{ name: "Newcomer" }, { name: "Resident" }, { name: "Citizen" }],
      },
    });

    const result = extractTownRanks(fiddle);

    expect(result).toStrictEqual([
      { levels: { end: 9, start: 0 }, name: "Newcomer" },
      { levels: { end: 19, start: 10 }, name: "Resident" },
      { levels: { end: 20, start: 20 }, name: "Citizen" },
    ]);
  });

  it("uses levels_per_rank to compute ranges", () => {
    const fiddle = makeFiddle({
      renown: {
        levels_per_rank: 5,
        ranks: [{ name: "Rank A" }, { name: "Rank B" }],
      },
    });

    const result = extractTownRanks(fiddle);

    expect(result[0].levels).toStrictEqual({ end: 4, start: 0 });
    expect(result[1].levels).toStrictEqual({ end: 5, start: 5 });
  });

  it("defaults to 10 levels per rank when field is missing", () => {
    const fiddle = makeFiddle({
      renown: {
        ranks: [{ name: "Rank A" }, { name: "Rank B" }],
      },
    });

    const result = extractTownRanks(fiddle);

    expect(result[0].levels).toStrictEqual({ end: 9, start: 0 });
    expect(result[1].levels).toStrictEqual({ end: 10, start: 10 });
  });

  it("rejects a rank without an English name", () => {
    const fiddle = makeFiddle({
      renown: {
        levels_per_rank: 10,
        ranks: [{}],
      },
    });

    expect(() => extractTownRanks(fiddle)).toThrow("Town rank at ordinal 0 has no English name");
  });

  it("handles many ranks for extended level ranges", () => {
    const fiddle = makeFiddle({
      renown: {
        levels_per_rank: 10,
        ranks: Array.from({ length: 11 }, (_value, index) => ({ name: `Rank ${index + 1}` })),
      },
    });

    const result = extractTownRanks(fiddle);

    expect(result).toHaveLength(11);
    expect(result[10].levels).toStrictEqual({ end: 100, start: 100 });
    expect(result[10].name).toBe("Rank 11");
  });
});
