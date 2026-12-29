import { afterEach, describe, expect, it, vi } from "vitest";

import type { AlmanacCategoryId, ItemId } from "#lib/types/tracker-data.js";

import { createAssetsLocalizer } from "../localize/localize.js";
import { ITEM_VARIANT_SETS } from "../overrides/item-variants.js";
import { evaluateExpressions } from "../parse/evaluate.js";
import { parseFiddle } from "../parse/parse-fiddle.js";
import { requireGameAssetsDir } from "../test-helpers.js";
import { extractAlmanac } from "./almanac.js";

const extractInstalledAlmanac = () => {
  const assetsDir = requireGameAssetsDir();
  const fiddle = parseFiddle(assetsDir).data;
  evaluateExpressions(fiddle);
  const log = vi.spyOn(console, "log").mockReturnValue(undefined);
  const { almanac, localeNames } = extractAlmanac(fiddle, createAssetsLocalizer(assetsDir), {
    reviewedVariants: ITEM_VARIANT_SETS,
  });
  return { almanac, localeNames, log };
};

describe("extractAlmanac — real assets", () => {
  afterEach(() => vi.restoreAllMocks());

  it("matches the verified fish, material, & furniture totals", () => {
    const { almanac } = extractInstalledAlmanac();

    const fish = almanac["fish" as AlmanacCategoryId];
    const furniture = almanac["furniture" as AlmanacCategoryId];
    const materials = almanac["materials" as AlmanacCategoryId];

    expect(fish.items).toHaveLength(148);
    expect(materials.items).toHaveLength(77);
    // 1.0.7's chicken statue rewards add the Golden Fence & eight gold animal statues. The game's
    // own almanac reads 1,017 in 1.0.8; single & double beds share one recipe row.
    expect(furniture.items).toHaveLength(1017);

    expect(fish.items.some((entry) => entry.itemIds.includes("basic_wood" as ItemId))).toBe(true);
    expect(materials.items.some((entry) => entry.itemIds.includes("perfect_ruby" as ItemId))).toBe(
      true,
    );
  });

  it("preserves distinct bed presentations in a single recipe row", () => {
    const { almanac } = extractInstalledAlmanac();
    const furniture = almanac["furniture" as AlmanacCategoryId];

    expect(furniture.items.filter((entry) => entry.recipeId === "emerald_bed")).toStrictEqual([
      {
        itemIds: [
          "emerald_bed_v1",
          "emerald_bed_v2",
          "emerald_double_bed_v1",
          "emerald_double_bed_v2",
        ],
        recipeId: "emerald_bed",
      },
    ]);
  });

  it("omits excluded item names & localizes turnip", () => {
    const { localeNames } = extractInstalledAlmanac();

    // 2,722 named items, less the four `ITEM_EXCLUSIONS`: three cutscene props & the unfinished
    // `gold_chest`.
    expect(Object.keys(localeNames.en)).toHaveLength(2718);
    expect(localeNames.en).not.toHaveProperty("balors_crate");
    expect(localeNames.en).not.toHaveProperty("gold_chest");
    expect(localeNames.en).not.toHaveProperty("harvest_day_pie");
    expect(localeNames.ja["turnip" as ItemId]).not.toBe(localeNames.en["turnip" as ItemId]);
  });

  it("reports Japanese fallbacks & nameless items", () => {
    const { log } = extractInstalledAlmanac();

    // 1.0.9 translated 126 more Japanese item names, so 188 still fall back to English.
    expect(log).toHaveBeenCalledWith(expect.stringContaining("ja: 188"));
    expect(log).toHaveBeenCalledWith("  Nameless items skipped (6):");
    expect(log).toHaveBeenCalledWith("    - other/misc/animal_cosmetic (missing name)");
    expect(log).toHaveBeenCalledWith("    - other/misc/stinky_stamina_potion (missing name)");
  });
});
