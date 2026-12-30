import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CONFETTI_COLOR_COUNT,
  RELATIONSHIP_LEVEL_COLOR_COUNT,
  TOWN_RANK_COLOR_COUNT,
  relationshipLevelColor,
  townRankColor,
} from "#lib/utils/palette.js";

const appCss = readFileSync(join(import.meta.dirname, "../../app.css"), "utf8");

const value = (name: string): number =>
  Number(new RegExp(`--z-${name}:\\s*(\\d+)`, "u").exec(appCss)?.[1]);

const defined = (name: string): boolean => new RegExp(`^\\s*--${name}:`, "mu").test(appCss);

describe("palette tokens", () => {
  it("defines every level, rank, & confetti token in app.css", () => {
    for (let level = 1; level <= RELATIONSHIP_LEVEL_COLOR_COUNT; level += 1) {
      expect(defined(`color-relationship-level-${level}`)).toBe(true);
    }
    for (let level = 1; level <= TOWN_RANK_COLOR_COUNT; level += 1) {
      expect(defined(`color-town-rank-${level}`)).toBe(true);
    }
    for (let level = 1; level <= CONFETTI_COLOR_COUNT; level += 1) {
      expect(defined(`color-confetti-${level}`)).toBe(true);
    }
  });

  it("defines no token beyond the counts", () => {
    expect(
      defined(`color-relationship-level-${(RELATIONSHIP_LEVEL_COLOR_COUNT + 1).toString()}`),
    ).toBe(false);
    expect(defined(`color-town-rank-${(TOWN_RANK_COLOR_COUNT + 1).toString()}`)).toBe(false);
    expect(defined(`color-confetti-${(CONFETTI_COLOR_COUNT + 1).toString()}`)).toBe(false);
  });

  it("maps zero-based indexes to one-based tokens", () => {
    expect(relationshipLevelColor(0)).toBe("var(--color-relationship-level-1)");
    expect(townRankColor(0)).toBe("var(--color-town-rank-1)");
    expect(townRankColor(TOWN_RANK_COLOR_COUNT - 1)).toBe(
      `var(--color-town-rank-${TOWN_RANK_COLOR_COUNT.toString()})`,
    );
  });

  it("clamps a rank past the ladder to the last token", () => {
    expect(townRankColor(TOWN_RANK_COLOR_COUNT + 5)).toBe(
      `var(--color-town-rank-${TOWN_RANK_COLOR_COUNT.toString()})`,
    );
  });
});

describe("z-index tokens", () => {
  it("orders chrome, panels, pickers, & dialogs", () => {
    const order = [
      "section-header",
      "page-header",
      "home-header",
      "toolbar",
      "panel",
      "picker",
      "dialog",
    ];
    const values = order.map((name) => value(name));

    expect(values.every((number) => Number.isInteger(number))).toBe(true);
    expect(values).toStrictEqual(values.toSorted((left, right) => left - right));
  });
});
