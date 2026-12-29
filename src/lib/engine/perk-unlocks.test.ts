import { describe, expect, it } from "vitest";

import { trackerData } from "#lib/data/index.js";
import type { PerkId, TrackerData } from "#lib/types/tracker-data.js";

import { buildPerkUnlocks, perkUnlocksFor } from "./perk-unlocks.js";

const perk = (id: string): PerkId => id as PerkId;

const fixture = {
  almanac: {
    flowers: {
      items: [{ itemIds: ["rose", "rose_gold"] }, { itemIds: ["tulip"] }],
    },
  },
  cosmetics: {
    hat_a: { sources: [{ perkId: "p1", type: "ritual_chamber" }] },
    hat_b: { sources: [{ storeId: "s", type: "store" }] },
  },
  items: {
    mist_held: { sources: [{ perkId: "p1", type: "perk" }] },
    rose: { sources: [{ perkId: "p1", type: "perk" }] },
    rose_gold: { sources: [{ perkId: "p1", type: "perk" }] },
    tulip: { sources: [{ storeId: "s", type: "store" }] },
  },
  recipes: {
    r1: {
      sources: [
        { perkId: "p2", type: "perk" },
        { biomeId: "b", type: "mines_chest" },
        { biomeId: "b", perkId: "p2", type: "mines_dig_site" },
      ],
    },
    r2: { sources: [{ biomeId: "b", perkId: "p1", type: "mines_chest" }] },
    r3: {
      sources: [
        { storeId: "s", type: "store", visibility: { perkId: "p3", type: "perkUnlocked" } },
      ],
    },
  },
} as unknown as TrackerData;

describe("buildPerkUnlocks", () => {
  const index = buildPerkUnlocks(fixture);

  it("indexes recipes, almanac entries, & cosmetics by the perk their sources name", () => {
    expect(index.get(perk("p1"))).toStrictEqual({
      almanac: ["rose"],
      cosmetics: ["hat_a"],
      recipes: ["r2"],
    });
  });

  it("counts a recipe once however many of its sources name the perk", () => {
    expect(index.get(perk("p2"))).toStrictEqual({ almanac: [], cosmetics: [], recipes: ["r1"] });
  });

  it("ignores perks that only gate a source's visibility", () => {
    expect(index.has(perk("p3"))).toBe(false);
  });
});

describe("perkUnlocksFor", () => {
  it("is undefined for a perk nothing links to", () => {
    expect(perkUnlocksFor(perk("nonexistent"))).toBeUndefined();
  });

  it("indexes the shipped data, with no empty entries", () => {
    const linked = [...buildPerkUnlocks(trackerData).values()];

    expect(linked.length).toBeGreaterThan(0);

    for (const unlocks of linked) {
      expect(
        unlocks.almanac.length + unlocks.cosmetics.length + unlocks.recipes.length,
      ).toBeGreaterThan(0);
    }
  });
});
