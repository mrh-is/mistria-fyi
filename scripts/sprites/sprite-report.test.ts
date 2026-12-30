import { describe, expect, it } from "vitest";

import { formatSpriteReport } from "./sprite-report.js";

describe(formatSpriteReport, () => {
  it("groups rows without a sprite by category & reason, & lists the Renown rewards", () => {
    const report = formatSpriteReport(
      [
        {
          art: { kind: "sprite", sprite: { id: "hat", kind: "cosmetics" } },
          category: "cosmetics",
          id: "hat",
          kind: "cosmetic",
        },
        {
          art: { kind: "none", reason: "No quest icon." },
          category: "quests",
          id: "a",
          kind: "quest",
        },
        {
          art: { kind: "none", reason: "No quest icon." },
          category: "quests",
          id: "b",
          kind: "quest",
        },
        { art: undefined, category: "recipes", id: "mystery", kind: "recipe" },
      ],
      [{ id: "hat", level: 2, sprite: { id: "hat", kind: "cosmetics" } }],
      ["items/gone (HTTP 404)"],
    );

    for (const coverageLine of [
      "1 of 4 Everything rows have a sprite.",
      "### quests (2)\n\n- No quest icon. (2)\n  - `a`, `b`",
      "### recipes (1)\n\n- **Gap:** no sprite & no no-art entry. (1)",
    ]) {
      expect(report).toContain(coverageLine);
    }

    expect(report).not.toContain("### cosmetics");

    for (const detail of [
      "- Level 2: `hat` → `cosmetics/hat`",
      "## Missing sprite files (1)\n\n- `items/gone (HTTP 404)`",
    ]) {
      expect(report).toContain(detail);
    }
  });

  it("says so when every row has a sprite", () => {
    expect(formatSpriteReport([], [])).toContain("## Rows without a sprite\n\nNone.");
  });
});
