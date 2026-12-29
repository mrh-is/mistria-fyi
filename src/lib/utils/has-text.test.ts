import { describe, expect, it } from "vitest";

import { hasText } from "./has-text.js";

describe("hasText", () => {
  it.each([
    ["a", true],
    [" ", true],
    ["", false],
    [null, false],
    [undefined, false],
  ])("for %j returns %s", (value, expected) => {
    expect(hasText(value)).toBe(expected);
  });
});
