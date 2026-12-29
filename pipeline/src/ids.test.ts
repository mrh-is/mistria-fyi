import { describe, expect, it } from "vitest";

import { toItemId } from "./ids.js";

describe("parsers for branded IDs", () => {
  it("returns the game's own ID unchanged", () => {
    expect(toItemId("copper_sword")).toBe("copper_sword");
  });

  it.each([undefined, null, "", 5, {}])("throws for a value that can't be an ID: %j", (value) => {
    expect(() => toItemId(value)).toThrow(TypeError);
  });

  it("names the field when it knows where the value came from", () => {
    expect(() => toItemId("", { fieldPath: "drops[0].item", sourcePath: "monsters.toml" })).toThrow(
      'Expected item ID for drops[0].item in monsters.toml, got ""',
    );
  });
});
