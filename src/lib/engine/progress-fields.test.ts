import { describe, expect, it } from "vitest";

import { createDefaultProgress, valueOfShape } from "./progress-fields.js";

describe("valueOfShape", () => {
  it("returns the field's own value", () => {
    const progress = createDefaultProgress();

    expect(valueOfShape(progress, "museum", "list")).toBe(progress.museum);
  });

  it("throws when the field has another shape", () => {
    expect(() => valueOfShape(createDefaultProgress(), "mineFloor", "list")).toThrow(
      "mineFloor has no list value.",
    );
  });

  it("throws when the field has no value", () => {
    expect(() => valueOfShape({}, "museum", "list")).toThrow("museum has no list value.");
  });
});
