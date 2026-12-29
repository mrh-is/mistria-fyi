import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { Cosmetic, CosmeticId, CosmeticSlot, TrackerData } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import { getExcludedCosmeticIds } from "../acquisition/exclusions.js";
import type { SourceDraft } from "../acquisition/required-sources.js";
import {
  expectArray,
  expectNonEmptyString,
  expectRecord,
  optionalBoolean,
  optionalString,
  tableAt,
  tableEntries,
} from "../data-shapes.js";
import { toCosmeticId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

interface CosmeticExtraction {
  readonly cosmetics: Readonly<Record<CosmeticId, SourceDraft<Cosmetic>>>;
  /** Every customization-menu slot in game order, with its sub-categories in game order. */
  readonly cosmeticSlots: TrackerData["cosmeticSlots"];
  readonly localeNames: Readonly<Record<LocaleCode, Readonly<Record<CosmeticId, string>>>>;
  /** Localized labels for every `ui_sub_category` key, from the character-customization menu. */
  readonly subCategoryLocaleNames: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>>;
}

/**
 * Player cosmetics use `player_assets/<id>/name`, rather than the tracker category path. Missing
 * entries are expected in beta translation tables and deliberately fall back to asset English.
 *
 * Each asset's `ui_slot` and `ui_sub_category` are taken verbatim; both must name a section and
 * entry of `ui/character_customization.toml`, which is what the game's wardrobe menu groups by.
 */
const COSMETIC_SLOTS: readonly CosmeticSlot[] = [
  "back",
  "bottom",
  "eyes",
  "face_gear",
  "facial_hair",
  "feet",
  "hair",
  "head_gear",
  "skin",
  "top",
];

const isCosmeticSlot = (value: unknown): value is CosmeticSlot =>
  COSMETIC_SLOTS.some((slot) => slot === value);

const readCosmeticSlot = (
  id: string,
  asset: Readonly<Record<string, unknown>>,
  cosmeticSlots: CosmeticExtraction["cosmeticSlots"],
) => {
  const rawSlot = asset.ui_slot;
  if (!isCosmeticSlot(rawSlot) || !Object.hasOwn(cosmeticSlots, rawSlot)) {
    throw new Error(
      `Player cosmetic "${id}" has ui_slot ${JSON.stringify(rawSlot)} with no section in ui/character_customization.toml`,
    );
  }
  const slot = rawSlot;
  const subCategory = optionalString(asset, "ui_sub_category");
  if (
    subCategory === undefined ||
    cosmeticSlots[slot]?.subCategories.includes(subCategory) !== true
  ) {
    throw new Error(
      `Player cosmetic "${id}" has ui_sub_category ${JSON.stringify(subCategory)} with no entry under "${slot}" in ui/character_customization.toml`,
    );
  }
  return { slot, subCategory };
};

const readCosmetic = (
  id: string,
  asset: Readonly<Record<string, unknown>>,
  cosmeticSlots: CosmeticExtraction["cosmeticSlots"],
) => {
  const { slot, subCategory } = readCosmeticSlot(id, asset, cosmeticSlots);

  const name = optionalString(asset, "name");
  if (!hasText(name)) {
    throw new Error(`Player cosmetic "${id}" has no English name for localization fallback`);
  }
  const cosmeticId = toCosmeticId(id);
  const cosmetic: SourceDraft<Cosmetic> = {
    slot,
    sources: optionalBoolean(asset, "default_unlocked") === true ? [{ type: "default" }] : [],
    subCategory,
  };
  return { cosmetic, cosmeticId, name };
};

const collectCosmetics = (
  {
    assets,
    fiddle,
    cosmeticSlots,
  }: Readonly<{
    assets: Readonly<Record<string, unknown>>;
    cosmeticSlots: CosmeticExtraction["cosmeticSlots"];
    fiddle: ParsedGameData;
  }>,
  localizer: Localizer,
  localeNames: Mutable<CosmeticExtraction["localeNames"]>,
) => {
  const result: Record<CosmeticId, SourceDraft<Cosmetic>> = {};
  const excluded = getExcludedCosmeticIds(fiddle);

  const includedAssets = tableEntries(assets).filter(([id]) => !excluded.has(toCosmeticId(id)));
  for (const [id, asset] of includedAssets) {
    const { cosmetic, cosmeticId, name } = readCosmetic(id, asset, cosmeticSlots);
    result[cosmeticId] = cosmetic;
    const { values } = localizer.localizeField({
      category: "player_assets",
      classification: "localizable",
      englishValue: name,
      field: "name",
      id,
    });
    for (const locale of LOCALE_CODES) {
      localeNames[locale][cosmeticId] = values[locale];
    }
  }
  return result;
};

const extractCosmetics = (fiddle: ParsedGameData, localizer: Localizer): CosmeticExtraction => {
  const localeNames = recordFromKeys<LocaleCode, Record<CosmeticId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  const assets = tableAt(fiddle, "player_assets");
  const { cosmeticSlots, subCategoryLocaleNames } = readCustomizationMenu(fiddle, localizer);
  if (!assets) {
    return { cosmeticSlots, cosmetics: {}, localeNames, subCategoryLocaleNames };
  }

  const result = collectCosmetics({ assets, cosmeticSlots, fiddle }, localizer, localeNames);

  console.log(`  Cosmetics: ${Object.keys(result).length}`);
  return { cosmeticSlots, cosmetics: result, localeNames, subCategoryLocaleNames };
};

const readSubCategory = (
  rawEntry: unknown,
  { section, index, sourceFile }: Readonly<{ index: number; section: string; sourceFile: string }>,
) => {
  const context = {
    fieldPath: `character_customization.${section}[${index}]`,
    sourcePath: sourceFile,
  };
  const entry = expectRecord(rawEntry, context);
  const key = expectNonEmptyString(entry.key, {
    ...context,
    fieldPath: `${context.fieldPath}.key`,
  });
  const name = expectNonEmptyString(entry.name, {
    ...context,
    fieldPath: `${context.fieldPath}.name`,
  });
  return { key, name };
};

const localizeSubCategory = (
  rawEntry: unknown,
  { section, index, sourceFile }: Readonly<{ index: number; section: string; sourceFile: string }>,
  {
    localizer,
    subCategoryLocaleNames,
  }: Readonly<{
    localizer: Localizer;
    subCategoryLocaleNames: Mutable<CosmeticExtraction["subCategoryLocaleNames"]>;
  }>,
): string => {
  const { key, name } = readSubCategory(rawEntry, { index, section, sourceFile });
  if (Object.hasOwn(subCategoryLocaleNames.en, key)) {
    throw new Error(`character_customization sub-category key "${key}" appears twice`);
  }
  const { values } = localizer.localizeField({
    category: `ui/character_customization/${section}`,
    classification: "localizable",
    englishValue: name,
    expectedEnglishValue: name,
    field: "name",
    id: index.toString(),
  });
  for (const locale of LOCALE_CODES) {
    subCategoryLocaleNames[locale][key] = values[locale];
  }
  return key;
};

const readSlotSubCategories = (
  rawEntries: unknown,
  { section, sourceFile }: Readonly<{ section: string; sourceFile: string }>,
  {
    localizer,
    subCategoryLocaleNames,
  }: Readonly<{
    localizer: Localizer;
    subCategoryLocaleNames: Mutable<CosmeticExtraction["subCategoryLocaleNames"]>;
  }>,
): string[] => {
  const entries = expectArray(rawEntries, {
    fieldPath: `character_customization.${section}`,
    sourcePath: sourceFile,
  });
  const subCategories: string[] = [];
  for (const [index, rawEntry] of entries.entries()) {
    const key = localizeSubCategory(
      rawEntry,
      { index, section, sourceFile },
      { localizer, subCategoryLocaleNames },
    );
    subCategories.push(key);
  }
  return subCategories;
};

const readCustomizationSlots = (
  customization: Readonly<Record<string, unknown>>,
  sourceFile: string,
  {
    localizer,
    subCategoryLocaleNames,
  }: Readonly<{
    localizer: Localizer;
    subCategoryLocaleNames: Mutable<CosmeticExtraction["subCategoryLocaleNames"]>;
  }>,
): CosmeticExtraction["cosmeticSlots"] => {
  const cosmeticSlots: Stateful<CosmeticExtraction["cosmeticSlots"]> = {};
  for (const [section, rawEntries] of Object.entries(customization)) {
    if (!isCosmeticSlot(section)) {
      throw new Error(`Unknown wardrobe slot character_customization.${section} in ${sourceFile}`);
    }
    const subCategories = readSlotSubCategories(
      rawEntries,
      { section, sourceFile },
      { localizer, subCategoryLocaleNames },
    );
    cosmeticSlots[section] = { subCategories };
  }
  return cosmeticSlots;
};

/**
 * The character-customization menu (`ui/character_customization.toml`) is one ordered array of
 * `{ key, name }` per slot section. The game localizes sub-category names by ordinal
 * (`ui/character_customization/<section>/<index>/name`), so the English `name` doubles as the
 * guard against upstream reordering. Labels are keyed by `key`, which is what `ui_sub_category`
 * references; slot order and sub-category order are the file's own.
 */
const readCustomizationMenu = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): Pick<CosmeticExtraction, "cosmeticSlots" | "subCategoryLocaleNames"> => {
  const subCategoryLocaleNames = recordFromKeys<LocaleCode, Record<string, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  const ui = tableAt(fiddle, "ui");
  const customization = tableAt(ui, "character_customization");
  if (!customization) {
    throw new Error("ui/character_customization.toml is missing");
  }
  const sourceFile = sourceFileFor(fiddle, "ui.character_customization");

  const cosmeticSlots = readCustomizationSlots(customization, sourceFile, {
    localizer,
    subCategoryLocaleNames,
  });
  return { cosmeticSlots, subCategoryLocaleNames };
};

export { extractCosmetics };
export type { CosmeticExtraction };
