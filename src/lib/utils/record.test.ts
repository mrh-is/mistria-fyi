import { describe, expect, it } from "vitest";

import { hasKey, lookup, mapNonEmpty, recordEntries, recordFromKeys } from "./record.js";

describe("mapNonEmpty", () => {
  it("maps every element in order, keeping the result non-empty", () => {
    const doubled = mapNonEmpty([1, 2, 3], (n, index) => n * 2 + index);

    expect(doubled).toStrictEqual([2, 5, 8]);

    const [first] = doubled;

    expect(first).toBe(2);
  });
});

describe("hasKey", () => {
  it("accepts only the record's own keys", () => {
    const record = { a: 1 };

    expect(hasKey(record, "a")).toBe(true);
    expect(hasKey(record, "b")).toBe(false);
    expect(hasKey(record, "toString")).toBe(false);
  });
});

describe("recordFromKeys", () => {
  it("creates one entry per key", () => {
    expect(recordFromKeys(["a", "b"], (key) => key.toUpperCase())).toStrictEqual({
      a: "A",
      b: "B",
    });
  });
});

describe("recordEntries", () => {
  it("returns every defined entry", () => {
    expect(recordEntries({ a: 1, b: 2 })).toStrictEqual([
      ["a", 1],
      ["b", 2],
    ]);
  });

  it("skips entries whose value is undefined", () => {
    const record: Partial<Record<"a" | "b", number>> = { a: 1, b: undefined };

    expect(recordEntries(record)).toStrictEqual([["a", 1]]);
  });

  it("keeps falsy values that are defined", () => {
    expect(recordEntries({ a: 0, b: "", c: false, d: null })).toStrictEqual([
      ["a", 0],
      ["b", ""],
      ["c", false],
      ["d", null],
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
