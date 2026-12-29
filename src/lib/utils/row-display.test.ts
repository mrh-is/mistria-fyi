import { describe, expect, it } from "vitest";

import { trackerRowDisplay } from "#lib/utils/row-display.js";

describe("trackerRowDisplay", () => {
  it("defaults to a visible, undimmed row", () => {
    expect(trackerRowDisplay({ completed: false })).toStrictEqual({
      dimmed: false,
      mode: "incomplete",
    });
  });

  it("carries the dimmed flag on visible rows", () => {
    expect(trackerRowDisplay({ completed: false, dimmed: true })).toStrictEqual({
      dimmed: true,
      mode: "incomplete",
    });
  });

  it("marks completed rows and carries the leaving flag", () => {
    expect(trackerRowDisplay({ completed: true })).toStrictEqual({
      leaving: false,
      mode: "completed",
    });
    expect(trackerRowDisplay({ completed: true, leaving: true })).toStrictEqual({
      leaving: true,
      mode: "completed",
    });
  });

  it("keeps a spoilered name spoilered even when completed", () => {
    expect(trackerRowDisplay({ completed: true, spoilered: true })).toStrictEqual({
      mode: "spoilered",
    });
    expect(trackerRowDisplay({ completed: false, spoilered: true })).toStrictEqual({
      mode: "spoilered",
    });
  });
});
