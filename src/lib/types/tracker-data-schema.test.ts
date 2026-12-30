import { parse, safeParse } from "valibot";
import type { InferOutput } from "valibot";
import { describe, expect, expectTypeOf, it } from "vitest";

import type { DeepReadonly } from "#lib/utils/deep-readonly.js";

import trackerDataJson from "../data/tracker-data.json";
import { ItemSchema, TrackerDataSchema } from "./tracker-data-schema.js";
import { VisibilityLeafSchema } from "./tracker-data-schema/conditions.js";
import { SourceSchema } from "./tracker-data-schema/sources.js";
import type { ItemId, Source, TrackerData } from "./tracker-data.js";

describe("tracker data schema", () => {
  it.each([
    { biomeId: "ancient_ruins", floor: 80, type: "biomeReached" },
    { state: "obtained", storeId: "merri", type: "storeUnlock" },
    { recipeId: 12, type: "recipeVisible" },
    { level: 2, questId: "bird_song", type: "heartQuestLevel", villagerId: "ryis" },
    { level: 20, perkId: "taste_maker", type: "perkTierReached" },
  ])("rejects malformed visibility references: %j", (condition) => {
    expect(safeParse(VisibilityLeafSchema, condition).success).toBe(false);
  });

  it("requires a single owner for a letter trigger date", () => {
    const source = { festivalId: "shooting_star", type: "reach_day" };

    expect(parse(SourceSchema, source)).toStrictEqual(source);
    expect(
      safeParse(SourceSchema, { ...source, triggerDate: { day: 28, season: "summer" } }).success,
    ).toBe(false);
  });

  it("preserves fixed-scroll grants while allowing items without them", () => {
    const item = { category: "misc", sources: [{ type: "default" }] };
    const items = [
      item,
      { ...item, recipeUnlocks: ["engagement_ring"] },
      { ...item, recipeUnlocks: ["chair", "table"] },
    ];

    for (const fixture of items) {
      expect(parse(ItemSchema, fixture)).toStrictEqual(fixture);
    }
  });

  it.each([null, "engagement_ring", [7]])(
    "rejects malformed scroll grants: %j",
    (recipeUnlocks) => {
      expect(
        safeParse(ItemSchema, {
          category: "misc",
          recipeUnlocks,
          sources: [{ type: "default" }],
        }).success,
      ).toBe(false);
    },
  );

  it("accepts the committed output without stripping or transforming fields", () => {
    expect(parse(TrackerDataSchema, trackerDataJson)).toStrictEqual(trackerDataJson);

    expectTypeOf<
      DeepReadonly<InferOutput<typeof TrackerDataSchema>>
    >().toEqualTypeOf<TrackerData>();
    expectTypeOf<TrackerData["items"][ItemId]["sources"][0]>().toEqualTypeOf<Source>();
  });

  it.each([
    ["version", 123],
    ["festivals", { test: { date: { day: 1, season: "autumn" } } }],
    ["villagers", { test: { birthday: { day: "3", season: "spring" } } }],
    ["skills", { test: { perkTiers: [{}, {}, {}, {}] } }],
    ["perkTierLevels", [1, 2, 3, 4, 5, 6]],
    [
      "cosmetics",
      { test: { slot: "unknown", sources: [{ type: "default" }], subCategory: "hat" } },
    ],
    ["items", { test: { category: "crop", sources: [] } }],
    ["items", { test: { category: "crop", sources: [{ type: "unknown" }] } }],
    ["items", { test: { category: "crop", sources: [{ type: "store" }] } }],
    ["quests", { ...trackerDataJson.quests, cooking: { test: { sources: [] } } }],
    [
      "quests",
      { ...trackerDataJson.quests, story: { test: { sources: [], townRankLevel: "20" } } },
    ],
    ["mount", { appearances: { test: { sources: [] } }, perks: {} }],
    ["mount", { appearances: {}, perks: { test: { sources: [] } } }],
    ["mount", { appearances: {} }],
    [
      "animals",
      {
        test: {
          cosmetics: {},
          variantTiers: [{ test: { source: { storeId: "shop", type: "store" } } }],
        },
      },
    ],
    ["renown", { ...trackerDataJson.renown, townRanks: [{ levels: { end: Infinity, start: 1 } }] }],
  ])("rejects a malformed %s section", (key, value) => {
    expect(safeParse(TrackerDataSchema, { ...trackerDataJson, [key]: value }).success).toBe(false);
  });

  it.each([
    { conditions: [], type: "all" },
    { condition: { seasons: ["autumn"], type: "season" }, type: "not" },
    { predicate: "unknown", type: "gamePredicate", value: undefined },
    { questId: "quest", state: "unavailable", type: "quest" },
    { type: "always", unexpected: true },
  ])("rejects malformed nested availability: $type", (availability) => {
    const data = {
      ...trackerDataJson,
      recipes: { test: { sources: [{ availability, storeId: "shop", type: "store" }] } },
    };

    expect(safeParse(TrackerDataSchema, data).success).toBe(false);
  });

  it("rejects unknown fields instead of silently discarding pipeline mistakes", () => {
    expect(safeParse(TrackerDataSchema, { ...trackerDataJson, unexpected: true }).success).toBe(
      false,
    );
    expect(
      safeParse(TrackerDataSchema, {
        ...trackerDataJson,
        villagers: { test: { birthday: { day: 1, season: "spring" }, name: "Untranslated" } },
      }).success,
    ).toBe(false);
  });

  it("accepts recursive conditions and JSON-safe unknown game predicates", () => {
    const availability = {
      conditions: [
        { condition: { type: "dateUnlocked" }, type: "not" },
        { predicate: "unknown", type: "gamePredicate", value: { nested: [null, true, 1, "x"] } },
      ],
      type: "all",
    };

    expect(
      safeParse(TrackerDataSchema, {
        ...trackerDataJson,
        categoryVisibility: { story: { conditions: [{ type: "always" }], type: "and" } },
        recipes: {
          test: {
            sources: [{ availability, storeId: "shop", type: "store" }],
            stationId: "kitchen",
          },
        },
      }).success,
    ).toBe(true);
  });

  it("rejects an incomplete crafting station registry", () => {
    const { stone_refinery: _refinery, ...stations } = trackerDataJson.stations;

    expect(safeParse(TrackerDataSchema, { ...trackerDataJson, stations }).success).toBe(false);
  });
});
