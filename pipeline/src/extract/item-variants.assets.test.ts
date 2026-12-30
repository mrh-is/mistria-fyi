import { describe, expect, it, vi } from "vitest";

import acquisitionCatalog from "#lib/i18n/catalogs/acquisition.json" with { type: "json" };
import { requireFixture } from "#lib/test-utils/require-fixture.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { ITEM_VARIANTS } from "#lib/types/tracker-data.js";
import type { ItemVariant } from "#lib/types/tracker-data.js";

import { forEachItem } from "../extractor-helpers.js";
import { createAssetsLocalizer } from "../localize/localize.js";
import { ITEM_VARIANT_TERMS } from "../overrides/item-variant-terms.js";
import { ITEM_VARIANT_SETS } from "../overrides/item-variants.js";
import { evaluateExpressions } from "../parse/evaluate.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { parseFiddle } from "../parse/parse-fiddle.js";
import { requireGameAssetsDir } from "../test-helpers.js";
import { extractAlmanac } from "./almanac.js";

const indexAlmanacVariants = (almanac: ReturnType<typeof extractAlmanac>["almanac"]) => {
  const variantByItem = new Map<string, ItemVariant>();
  for (const { items } of Object.values(almanac)) {
    for (const { itemIds, variant } of items) {
      if (variant) {
        variantByItem.set(itemIds[0], variant);
      }
    }
  }

  return variantByItem;
};

const readInstalledVariants = () => {
  const assetsDir = requireGameAssetsDir();
  const fiddle = parseFiddle(assetsDir).data;
  evaluateExpressions(fiddle);
  const localizer = createAssetsLocalizer(assetsDir);
  vi.spyOn(console, "log").mockReturnValue(undefined);
  // Throws on any set the table doesn’t cover, or any review that no longer matches.
  const { almanac } = extractAlmanac(fiddle, localizer, { reviewedVariants: ITEM_VARIANT_SETS });
  vi.restoreAllMocks();

  const variantByItem = indexAlmanacVariants(almanac);
  return { fiddle, localizer, variantByItem };
};

const indexItemDescriptions = (fiddle: ParsedGameData) => {
  const items: Record<string, { category: string; description: string }> = {};
  const onItem = vi.fn<Parameters<typeof forEachItem>[1]>();
  forEachItem(fiddle, onItem);
  for (const [id, item, { subCategory, topCategory }] of onItem.mock.calls) {
    items[id] = {
      category: `items/${topCategory}/${subCategory}`,
      description: String(item.description),
    };
  }
  return items;
};

interface VariantTermFixtures {
  items: ReturnType<typeof indexItemDescriptions>;
  localizer: ReturnType<typeof createAssetsLocalizer>;
  variantByItem: Map<string, ItemVariant>;
}

const translatedLocales = LOCALE_CODES.filter((locale) => locale !== "en").toSorted();
const expectVariantTerms = (
  variant: ItemVariant,
  { items, localizer, variantByItem }: VariantTermFixtures,
): void => {
  const { evidence, game } = ITEM_VARIANT_TERMS[variant];

  if (game.length === 0) {
    return;
  }

  const evidenceId = requireFixture(evidence, `Missing description evidence for ${variant}`);

  // A “from game” term needs a row with this variant whose description that locale translates.
  expect([variant, variantByItem.get(evidenceId)]).toStrictEqual([variant, variant]);

  const { category, description } = items[evidenceId];
  const { fallbackLocales } = localizer.localizeField({
    category,
    classification: "localizable",
    englishValue: description,
    field: "description",
    id: evidenceId,
    logMissing: false,
  });
  const gameLocales: readonly LocaleCode[] = game;

  expect([variant, fallbackLocales.filter((locale) => gameLocales.includes(locale))]).toStrictEqual(
    [variant, []],
  );
};

describe("item variants — real assets", () => {
  it("covers every same-name set, & sources each variant’s message in every locale", () => {
    const { variantByItem } = readInstalledVariants();

    expect(new Set(variantByItem.values())).toStrictEqual(new Set(ITEM_VARIANTS));

    // Check the stored translations directly so an English fallback cannot satisfy the test.
    const variantMessages: { translations: Partial<Record<LocaleCode, string | string[]>> }[] =
      acquisitionCatalog.filter(({ references }) =>
        references.some(({ file }) => file === "src/lib/data/item-variants.ts"),
      );

    expect(variantMessages).toHaveLength(ITEM_VARIANTS.length);
    expect(new Set(variantMessages.map(({ translations }) => translations.en)).size).toBe(
      ITEM_VARIANTS.length,
    );

    for (const { translations } of variantMessages) {
      for (const locale of LOCALE_CODES) {
        expect(
          translations[locale],
          `${locale} variant label for ${String(translations.en)}`,
        ).toMatch(/\S/u);
      }
    }
  });

  it("matches game-sourced variant terms to localized native descriptions", () => {
    const { fiddle, localizer, variantByItem } = readInstalledVariants();
    const items = indexItemDescriptions(fiddle);
    for (const variant of ITEM_VARIANTS) {
      const { game, machine } = ITEM_VARIANT_TERMS[variant];

      expect([variant, [...game, ...machine].toSorted()]).toStrictEqual([
        variant,
        translatedLocales,
      ]);

      expectVariantTerms(variant, { items, localizer, variantByItem });
    }
  });
});
