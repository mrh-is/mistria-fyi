import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TRACKED_QUEST_GROUPS,
  appendToMultimap,
  buildQuestTypeIndex,
  firstRequiredItemId,
  forEachItem,
  forEachQuest,
  forEachStockEntry,
  minesBiomeId,
  scrollTargetOf,
  titleCase,
} from "./extractor-helpers.js";
import { makeFiddle as makeFiddleBase } from "./test-helpers.js";

const makeFiddle = (overrides: Record<string, unknown> = {}) =>
  makeFiddleBase({ items: {}, quests: {}, ...overrides });

const visitStoryQuests = (quests: unknown): void => {
  forEachQuest(makeFiddle({ quests }), ["story_quests"], () => {});
};

describe("forEachItem", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("produces no callbacks when items root is absent", () => {
    const fiddle = makeFiddle({ items: undefined });
    const calls: unknown[][] = [];
    forEachItem(fiddle, (...args) => {
      calls.push(args);
    });

    expect(calls).toHaveLength(0);
  });

  it("produces no callbacks when items root is an empty object", () => {
    const fiddle = makeFiddle({ items: {} });
    const calls: unknown[][] = [];
    forEachItem(fiddle, (...args) => {
      calls.push(args);
    });

    expect(calls).toHaveLength(0);
  });

  it("rejects an array in place of an item", () => {
    const fiddle = makeFiddle({ items: { cooking: { meals: { soup: [{ name: "Soup" }] } } } });

    expect(() => {
      forEachItem(fiddle, () => {});
    }).toThrow("Expected record for soup");
  });

  it("skips default entries", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          set_a: {
            default: { name: "Default" },
            table: { name: "Table" },
          },
        },
      },
    });
    const ids: string[] = [];
    forEachItem(fiddle, (itemId) => {
      ids.push(itemId);
    });

    expect(ids).toStrictEqual(["table"]);
  });

  it("skips null entries", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          set_a: {
            null_item: null,
            valid_item: { name: "Chair" },
          },
        },
      },
    });
    const ids: string[] = [];
    forEachItem(fiddle, (itemId) => {
      ids.push(itemId);
    });

    expect(ids).toStrictEqual(["valid_item"]);
  });

  it("skips primitive (non-object) entries", () => {
    const fiddle = makeFiddle({
      items: {
        other: {
          misc: {
            num_item: 42,
            str_item: "hello",
            valid_item: { name: "Gem" },
          },
        },
      },
    });
    const ids: string[] = [];
    forEachItem(fiddle, (itemId) => {
      ids.push(itemId);
    });

    expect(ids).toStrictEqual(["valid_item"]);
  });

  it("valid item callback receives itemId, item record, topCategory, and subCategory", () => {
    const itemRecord = { name: "Wooden Chair" };
    const fiddle = makeFiddle({
      items: {
        furniture: {
          seating: {
            wooden_chair: itemRecord,
          },
        },
      },
    });
    const calls: [string, Record<string, unknown>, string, string][] = [];
    forEachItem(fiddle, (itemId, item, topCat, subCat) => {
      calls.push([itemId, item, topCat, subCat]);
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toStrictEqual(["wooden_chair", itemRecord, "furniture", "seating"]);
  });

  it("iterates items across multiple top categories and sub categories", () => {
    const fiddle = makeFiddle({
      items: {
        furniture: {
          seating: { chair: { name: "Chair" } },
          tables: { desk: { name: "Desk" } },
        },
        other: {
          crops: { carrot: { name: "Carrot" } },
        },
      },
    });
    const calls: string[] = [];
    forEachItem(fiddle, (itemId) => {
      calls.push(itemId);
    });

    expect(calls).toStrictEqual(["chair", "desk", "carrot"]);
  });
});

describe("tracked quest groups", () => {
  it("contains exactly the six tracked quest group keys", () => {
    expect(TRACKED_QUEST_GROUPS).toStrictEqual([
      "story_quests",
      "heart_quests",
      "fetch_quests",
      "crown_quests",
      "stillwell_challenges",
      "tali_challenges",
    ]);
  });

  it("builds a normalized quest-type index for every tracked group", () => {
    const fiddle = makeFiddle({
      quests: {
        crown_quests: { crown_case: {} },
        fetch_quests: { fetch_case: {} },
        heart_quests: { heart_case: {} },
        stillwell_challenges: { mission_case: {} },
        story_quests: { story_case: {} },
        tali_challenges: { cooking_case: {} },
      },
    });

    expect(buildQuestTypeIndex(fiddle)).toStrictEqual(
      new Map([
        ["cooking_case", "cooking"],
        ["crown_case", "crown"],
        ["fetch_case", "fetch"],
        ["heart_case", "heart"],
        ["mission_case", "mission"],
        ["story_case", "story"],
      ]),
    );
  });

  it("rejects a quest ID assigned to conflicting normalized types", () => {
    const fiddle = makeFiddle({
      quests: {
        fetch_quests: { duplicate: {} },
        story_quests: { duplicate: {} },
      },
    });

    expect(() => buildQuestTypeIndex(fiddle)).toThrow(
      'Quest "duplicate" appears in both story and fetch groups',
    );
  });
});

describe("forEachQuest", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockReturnValue(undefined);
    vi.spyOn(console, "warn").mockReturnValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("produces no callbacks when quests root is absent", () => {
    const fiddle = makeFiddle({ quests: undefined });
    const calls: unknown[][] = [];
    forEachQuest(fiddle, TRACKED_QUEST_GROUPS, (...args) => {
      calls.push(args);
    });

    expect(calls).toHaveLength(0);
  });

  it("produces no callbacks when quest groups array is empty", () => {
    const fiddle = makeFiddle({
      quests: { fetch_quests: { q1: { name: "Quest 1" } } },
    });
    const calls: unknown[][] = [];
    forEachQuest(fiddle, [], (...args) => {
      calls.push(args);
    });

    expect(calls).toHaveLength(0);
  });

  it("skips default entries", () => {
    const fiddle = makeFiddle({
      quests: {
        fetch_quests: {
          default: { name: "Default" },
          real_quest: { name: "Real Quest" },
        },
      },
    });
    const ids: string[] = [];
    forEachQuest(fiddle, ["fetch_quests"], (_type, questId) => {
      ids.push(questId);
    });

    expect(ids).toStrictEqual(["real_quest"]);
  });

  it("skips null quest records", () => {
    const fiddle = makeFiddle({
      quests: {
        fetch_quests: {
          null_quest: null,
          valid_quest: { name: "Valid" },
        },
      },
    });
    const ids: string[] = [];
    forEachQuest(fiddle, ["fetch_quests"], (_type, questId) => {
      ids.push(questId);
    });

    expect(ids).toStrictEqual(["valid_quest"]);
  });

  it("callback receives questType, questId, and quest record", () => {
    const questRecord = { name: "Fetch Apples" };
    const fiddle = makeFiddle({
      quests: {
        fetch_quests: {
          fetch_apples: questRecord,
        },
      },
    });
    const calls: [string, string, Record<string, unknown>][] = [];
    forEachQuest(fiddle, ["fetch_quests"], (type, id, quest) => {
      calls.push([type, id, quest]);
    });

    expect(calls).toHaveLength(1);
    expect(calls[0]).toStrictEqual(["fetch_quests", "fetch_apples", questRecord]);
  });

  it("honors caller-provided quest subsets", () => {
    const fiddle = makeFiddle({
      quests: {
        fetch_quests: { q1: { name: "Q1" } },
        heart_quests: { q3: { name: "Q3" } },
        story_quests: { q2: { name: "Q2" } },
      },
    });
    const types: string[] = [];
    forEachQuest(fiddle, ["fetch_quests", "story_quests"], (type) => {
      types.push(type);
    });

    expect(types).toStrictEqual(["fetch_quests", "story_quests"]);
  });

  it("rejects an array in place of a quest or a quest group", () => {
    expect(() => {
      visitStoryQuests({ story_quests: { mill: [{ name: "Mill" }] } });
    }).toThrow("Expected record for mill");
    expect(() => {
      visitStoryQuests({ story_quests: [{ name: "Mill" }] });
    }).toThrow("Expected record for story_quests");
  });

  it("skips quest groups not present in fiddle", () => {
    const fiddle = makeFiddle({ quests: {} });
    const calls: unknown[][] = [];
    forEachQuest(fiddle, TRACKED_QUEST_GROUPS, (...args) => {
      calls.push(args);
    });

    expect(calls).toHaveLength(0);
  });
});

describe("titleCase", () => {
  it("capitalizes each snake_case word & joins with spaces", () => {
    expect(titleCase("fruit_tree_sapling")).toBe("Fruit Tree Sapling");
  });

  it("leaves a single word capitalized & an empty key empty", () => {
    expect(titleCase("farming")).toBe("Farming");
    expect(titleCase("")).toBe("");
  });
});

describe("appendToMultimap", () => {
  it("creates a list on first use and appends after that", () => {
    const map = new Map<string, number[]>();
    appendToMultimap(map, "a", 1);
    appendToMultimap(map, "a", 2);
    appendToMultimap(map, "b", 3);

    expect([...map]).toStrictEqual([
      ["a", [1, 2]],
      ["b", [3]],
    ]);
  });
});

const questRequiring = (...hasItems: unknown[]) => ({
  stages: hasItems.map((has_item) => ({ requirements: { has_item } })),
});

describe("firstRequiredItemId", () => {
  it.each([
    ["an item ID", "turnip"],
    ["an item table", { turnip: 5 }],
    ["an array of tables", [{ turnip: 5 }, { potato: 1 }]],
  ])("reads the first item from %s", (_label, hasItem) => {
    expect(firstRequiredItemId("q", questRequiring(hasItem))).toBe("turnip");
  });

  it("scans stages in order, skipping stages without a requirement", () => {
    expect(
      firstRequiredItemId("q", {
        stages: [{}, { requirements: {} }, ...questRequiring("turnip").stages],
      }),
    ).toBe("turnip");
  });

  it("returns undefined when no stage requires an item", () => {
    expect(firstRequiredItemId("q", { stages: [{ requirements: {} }] })).toBeUndefined();
    expect(firstRequiredItemId("q", {})).toBeUndefined();
  });

  it.each([
    ["an empty array", []],
    ["an array of item IDs", ["turnip", "potato"]],
    ["a mixed array", [{ turnip: 1 }, "potato"]],
    ["a nested array", [[{ turnip: 1 }]]],
    ["an array holding an empty table", [{ turnip: 1 }, {}]],
    ["an empty table", {}],
    ["an empty item ID", ""],
    ["a number", 5],
  ])("rejects %s instead of guessing", (_label, hasItem) => {
    expect(() => firstRequiredItemId("fetch_turnips", questRequiring(hasItem))).toThrow(
      /quest "fetch_turnips" stage 0 has_item/u,
    );
  });
});

describe("forEachStockEntry", () => {
  it("visits constant, then seasonal, then random stock for every non-default store", () => {
    const fiddle = makeFiddle({
      stores: {
        default: { categories: [{ constant_stock: ["template"] }] },
        general: {
          categories: [
            {
              constant_stock: ["seeds"],
              random_stock: [{ item: "lamp" }],
              seasonal: { spring: ["tulip"] },
            },
          ],
        },
      },
    });
    const visits: unknown[] = [];

    forEachStockEntry(fiddle, (storeId, entry, season) => {
      visits.push([storeId, entry, season]);
    });

    expect(visits).toStrictEqual([
      ["general", "seeds", undefined],
      ["general", "tulip", "spring"],
      ["general", { item: "lamp" }, undefined],
    ]);
  });

  it.each([
    ["constant_stock", { constant_stock: "carrot" }],
    ["random_stock", { random_stock: { item: "carrot" } }],
    ["summer", { seasonal: { summer: "carrot" } }],
    ["categories[0]", "carrot"],
  ])("throws for a malformed %s instead of dropping its items", (field, category) => {
    const fiddle = makeFiddle({ stores: { general: { categories: [category] } } });

    expect(() => {
      forEachStockEntry(fiddle, vi.fn<() => void>());
    }).toThrow(field);
  });

  it("does nothing without stores", () => {
    const onEntry = vi.fn<() => void>();
    forEachStockEntry(makeFiddle(), onEntry);

    expect(onEntry).not.toHaveBeenCalled();
  });
});

describe("minesBiomeId", () => {
  it.each([
    ["Upper Mines", "upper_mines"],
    ["The Tide Caverns", "tide_caverns"],
    ["Ancient Ruins", "ancient_ruins"],
  ])("derives %s as %s", (name, id) => {
    expect(minesBiomeId(name)).toBe(id);
  });
});

describe("scrollTargetOf", () => {
  it("prefers recipe_scroll over crafting_scroll", () => {
    expect(scrollTargetOf({ crafting_scroll: "b", recipe_scroll: "a" })).toBe("a");
    expect(scrollTargetOf({ crafting_scroll: "b" })).toBe("b");
    expect(scrollTargetOf({ item: "c" })).toBeUndefined();
  });
});
