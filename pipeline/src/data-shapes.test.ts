import { describe, expect, it } from "vitest";

import {
  childTables,
  expectNumber,
  expectNumberArray,
  expectOneOf,
  expectRecord,
  expectRecordArray,
  expectString,
  expectStringArray,
  optionalBoolean,
  optionalNumber,
  optionalString,
  recordTableSource,
  stringsIn,
  tableAt,
  tableEntries,
  tablesIn,
} from "./data-shapes.js";

const context = { entityId: "copper_sword", fieldPath: "value", sourcePath: "items/weapons.toml" };

describe("parsed field guards", () => {
  it("returns valid values", () => {
    expect(expectString("", context)).toBe("");
    expect(expectNumber(0, context)).toBe(0);
    expect(expectNumberArray([0, 5], context)).toStrictEqual([0, 5]);

    const record = { id: "axe" };

    expect(expectRecord(record, context)).toBe(record);
  });

  it.each([null, undefined, [], {}, 1])(
    "rejects non-string values with provenance: %j",
    (value) => {
      expect(() => expectString(value, context)).toThrow(
        "copper_sword.value in items/weapons.toml",
      );
    },
  );

  it.each([null, undefined, "5", Number.NaN, Infinity])("rejects invalid numbers: %j", (value) => {
    expect(() => expectNumber(value, context)).toThrow("copper_sword.value in items/weapons.toml");
  });

  it.each([null, undefined, [], "record", 1])("rejects non-record values: %j", (value) => {
    expect(() => expectRecord(value, context)).toThrow("copper_sword.value in items/weapons.toml");
  });

  it("identifies the invalid array element", () => {
    expect(() => expectNumberArray([0, "5"], context)).toThrow(
      "copper_sword.value[1] in items/weapons.toml",
    );
  });
});

describe("optional fields", () => {
  it("returns undefined only for an absent field", () => {
    expect(optionalString({}, "name")).toBeUndefined();
    expect(optionalString(undefined, "name")).toBeUndefined();
    expect(optionalString({ name: "" }, "name")).toBe("");
    expect(optionalNumber({ tier: 0 }, "tier")).toBe(0);
  });

  it("throws for a field of the wrong type", () => {
    expect(() => optionalString({ name: 5 }, "name")).toThrow("Expected string for name");
    expect(() => optionalNumber({ tier: "5" }, "tier")).toThrow("Expected finite number for tier");
    expect(() => optionalBoolean({ is_chest: 1 }, "is_chest")).toThrow(
      "Expected boolean for is_chest in fiddle, got 1",
    );
  });

  it("keeps an absent flag apart from a false one", () => {
    expect(optionalBoolean({}, "is_chest")).toBeUndefined();
    expect(optionalBoolean({ is_chest: false }, "is_chest")).toBe(false);
  });
});

describe("errors for a parsed table", () => {
  it("name the entity, field, & file", () => {
    const soup = { name: 5, recipe: [{ item: 5 }], value: "free" };
    const meals = { bread: "stale", soup };
    recordTableSource(meals, "items.cooking.meals", "items/cooking/meals.toml");

    expect(() => optionalString(soup, "name")).toThrow(
      "Expected string for items.cooking.meals.soup.name in items/cooking/meals.toml",
    );
    expect(() => optionalString(soup.recipe[0], "item")).toThrow(
      "items.cooking.meals.soup.recipe[0].item in items/cooking/meals.toml",
    );
    expect(() => tableAt({ meals }, "meals", "soup", "value")).toThrow(
      "items.cooking.meals.soup.value in items/cooking/meals.toml",
    );
    expect(() => tableEntries(meals)).toThrow(
      "items.cooking.meals.bread in items/cooking/meals.toml",
    );
  });
});

describe("tables", () => {
  const root = { items: { other: { carrot: { stars: 1 }, default: { stars: 0 } } } };

  it("reads a nested table, or undefined when a step is absent", () => {
    expect(tableAt(root, "items", "other", "carrot")).toStrictEqual({ stars: 1 });
    expect(tableAt(root, "items", "tools", "axe")).toBeUndefined();
    expect(tableAt(undefined, "items")).toBeUndefined();
  });

  it("throws when a step holds something other than a table", () => {
    expect(() => tableAt({ items: [] }, "items", "other")).toThrow("Expected record for items");
    expect(() => tableAt({ items: { other: null } }, "items", "other")).toThrow(
      "Expected record for items.other",
    );
  });

  it("lists entries without the default template, and rejects a stray value", () => {
    expect(tableEntries(root.items.other)).toStrictEqual([["carrot", { stars: 1 }]]);
    expect(tableEntries(undefined)).toStrictEqual([]);
    expect(() => tableEntries({ carrot: "orange" })).toThrow("Expected record for carrot");
  });

  it("lists child tables, skips single values, and rejects an array", () => {
    expect(childTables({ carrot: { stars: 1 }, count: 2, empty: null })).toStrictEqual([
      ["carrot", { stars: 1 }],
    ]);
    expect(() => childTables({ carrot: [{ stars: 1 }] })).toThrow("Expected record for carrot");
  });
});

describe("arrays", () => {
  it("keeps only the matching entries when the others are allowed", () => {
    expect(tablesIn([{ stars: 1 }, "b", null])).toStrictEqual([{ stars: 1 }]);
    expect(stringsIn(["a", 1, null])).toStrictEqual(["a"]);
    expect(tablesIn(undefined)).toStrictEqual([]);
    expect(stringsIn("a")).toStrictEqual([]);
  });

  it("throws for a mismatched entry when they must all match", () => {
    expect(() => expectRecordArray([{}, "b"], context)).toThrow("copper_sword.value[1]");
    expect(() => expectStringArray(["a", 1], context)).toThrow("Expected string at index 1");
  });

  it("throws for a hole instead of skipping it", () => {
    const holes: unknown[] = [];
    holes.length = 1;

    expect(() => expectNumberArray(holes, context)).toThrow("copper_sword.value[0]");
    expect(() => expectRecordArray(holes, context)).toThrow("copper_sword.value[0]");
    expect(() => expectStringArray(holes, context)).toThrow("Expected string at index 0");
  });
});

describe("expectOneOf", () => {
  it("returns a listed value and rejects any other", () => {
    expect(expectOneOf(["spring", "fall"], "fall", "season")).toBe("fall");
    expect(() => expectOneOf(["spring", "fall"], "autumn", "season")).toThrow(
      'Expected season to be one of spring, fall, got "autumn"',
    );
  });
});
