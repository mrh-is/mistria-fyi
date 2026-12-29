import { describe, expect, it } from "vitest";

import { hasKey, lookup, mapNonEmpty, recordEntries, recordFromKeys } from "./record.js";

describe("mapNonEmpty", () => {
  it("maps every element in order, keeping the result non-empty", () => {
    const doubled = mapNonEmpty([1, 2, 3], (value, index) => value * 2 + index);

    expect(doubled).toStrictEqual([2, 5, 8]);

    const [first] = doubled;

    expect(first).toBe(2);
  });
});

describe("hasKey", () => {
  it("accepts only the record's own keys", () => {
    const record = { iron: 1 };

    expect(hasKey(record, "iron")).toBe(true);
    expect(hasKey(record, "wood")).toBe(false);
    expect(hasKey(record, "toString")).toBe(false);
  });
});

describe("recordFromKeys", () => {
  it("creates one entry per key", () => {
    expect(recordFromKeys(["iron", "wood"], (key) => key.toUpperCase())).toStrictEqual({
      iron: "IRON",
      wood: "WOOD",
    });
  });
});

describe("recordEntries", () => {
  it("returns every defined entry", () => {
    expect(recordEntries({ iron: 1, wood: 2 })).toStrictEqual([
      ["iron", 1],
      ["wood", 2],
    ]);
  });

  it("skips entries whose value is undefined", () => {
    const record: Partial<Record<"iron" | "wood", number>> = { iron: 1, wood: undefined };

    expect(recordEntries(record)).toStrictEqual([["iron", 1]]);
  });

  it("keeps falsy values that are defined", () => {
    expect(recordEntries({ count: 0, done: false, note: "", partner: null })).toStrictEqual([
      ["count", 0],
      ["done", false],
      ["note", ""],
      ["partner", null],
    ]);
  });
});

describe("lookup", () => {
  it("returns the entry, or undefined for a key the record lacks", () => {
    const floors: Record<string, number> = { ruins: 0 };

    expect(lookup(floors, "ruins")).toBe(0);
    expect(lookup(floors, "caverns")).toBeUndefined();
    expect(lookup(floors, "toString")).toBeUndefined();
  });
});
