import { describe, expect, it } from "vitest";

import { toItemId } from "./ids.js";

describe("parsers for branded IDs", () => {
  it("returns the game's own ID unchanged", () => {
    expect(toItemId("copper_sword")).toBe("copper_sword");
  });

  it.each([undefined, null, "", 5, {}])("throws for a value that can't be an ID: %j", (value) => {
    expect(() => toItemId(value)).toThrow(TypeError);
  });
});
