import { describe, expect, it } from "vitest";

import { entriesToRecord, validateReviewedEntries } from "./entry.js";

const entry = { evidence: "native table inspected", id: "one", reason: "runtime-only", value: 1 };

describe("reviewed entries", () => {
  it("requires an independently present native target", () => {
    expect(() => {
      validateReviewedEntries("test", [entry], { isNative: () => false, nativeIds: new Set() });
    }).toThrow("Missing reviewed test target");
  });

  it("fails when native data gains the reviewed fact", () => {
    expect(() => {
      validateReviewedEntries("test", [entry], {
        isNative: () => true,
        nativeIds: new Set(["one"]),
      });
    }).toThrow("Obsolete reviewed test entry");
  });

  it("requires provenance and unique IDs", () => {
    expect(() => {
      validateReviewedEntries("test", [{ ...entry, evidence: "" }], {
        isNative: () => false,
        nativeIds: new Set(["one"]),
      });
    }).toThrow("Invalid or duplicate");
    expect(() => {
      validateReviewedEntries("test", [entry, entry], {
        isNative: () => false,
        nativeIds: new Set(["one"]),
      });
    }).toThrow("Invalid or duplicate");
  });

  it("projects validated values without provenance in output", () => {
    validateReviewedEntries("test", [entry], {
      isNative: () => false,
      nativeIds: new Set(["one"]),
    });

    expect(entriesToRecord([entry])).toStrictEqual({ one: 1 });
  });
});
