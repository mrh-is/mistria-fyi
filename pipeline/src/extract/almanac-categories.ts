import type { LocaleCode } from "#lib/types/locale.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { ItemId } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { expectRecordArray, expectString, expectStringArray, tableAt } from "../data-shapes.js";
import { toItemId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { AlmanacItem } from "./almanac-items.js";

/**
 * The game's `icon_sprite` name per item, keyed by item ID. Used only to locate the source PNG
 * during sprite extraction; the final `Item` in `tracker-data.json` has no icon field, since sprite
 * URLs are resolved from the item ID itself (see `src/lib/sprites/sprite-url.ts`).
 */
type ItemIconSpriteIndex = Readonly<Record<string, string>>;

/**
 * Extracts both named item metadata and visible almanac rows. The metadata index includes every
 * accepted named item, while the almanac contains only items assigned to a UI-defined category.
 */
type ItemMetadataIndex = Readonly<Record<string, { readonly category: string }>>;

interface RawAlmanacCategory {
  readonly key: string;
  /** The `misc_local` key of the category's label; defaults to `key` unless `local_key` overrides it. */
  readonly localKey: string;
  readonly tags: readonly string[];
}

const indexCategoryTags = (rawCategories: readonly RawAlmanacCategory[]): Map<string, number[]> => {
  const tagToCategoryIndices = new Map<string, number[]>();
  for (let index = 0; index < rawCategories.length; index++) {
    for (const tag of rawCategories[index].tags) {
      const indices = tagToCategoryIndices.get(tag) ?? [];
      indices.push(index);
      tagToCategoryIndices.set(tag, indices);
    }
  }
  return tagToCategoryIndices;
};

const ACQUISITION_TAGS = new Set(["dive", "fishable"]);

const preferAlmanacCategory = (
  chosen: Readonly<{ index: number; isAcquisition: boolean }> | undefined,
  index: number,
  isAcquisition: boolean,
): { index: number; isAcquisition: boolean } => {
  if (
    !chosen ||
    (!isAcquisition && chosen.isAcquisition) ||
    (isAcquisition === chosen.isAcquisition && index < chosen.index)
  ) {
    return { index, isAcquisition };
  }
  return chosen;
};

const collectCategoryMatches = (
  item: AlmanacItem,
  tagToCategoryIndices: ReadonlyMap<string, readonly number[]>,
  matchedCategoryIndices: Mutable<Set<number>>,
) => {
  let chosen: { index: number; isAcquisition: boolean } | undefined;
  for (const tag of item.tags) {
    for (const index of tagToCategoryIndices.get(tag) ?? []) {
      matchedCategoryIndices.add(index);
      chosen = preferAlmanacCategory(chosen, index, ACQUISITION_TAGS.has(tag));
    }
  }
  return chosen?.index;
};

const matchItemCategories = (
  item: AlmanacItem,
  tagToCategoryIndices: ReadonlyMap<string, readonly number[]>,
) => {
  const matchedCategoryIndices = new Set<number>();
  const assignedIdx = collectCategoryMatches(item, tagToCategoryIndices, matchedCategoryIndices);
  return { assignedIdx, matchedCategoryIndices };
};

const localizeAlmanacItem = (
  item: AlmanacItem,
  localizer: Localizer,
  {
    localeNames,
    fallbackCounts,
  }: Readonly<{
    fallbackCounts: Mutable<Record<LocaleCode, number>>;
    localeNames: Mutable<Record<LocaleCode, Record<ItemId, string>>>;
  }>,
): void => {
  const itemId = toItemId(item.id);
  const { fallbackLocales, values } = localizer.localizeField({
    category: `items/${item.topCategory}/${item.subCategory}`,
    classification: "localizable",
    englishValue: item.name,
    field: "name",
    id: item.id,
    logMissing: false,
  });
  for (const locale of LOCALE_CODES) {
    localeNames[locale][itemId] = values[locale];
  }
  for (const locale of fallbackLocales) {
    fallbackCounts[locale]++;
  }
};

const addCategorizedItem = (
  item: AlmanacItem,
  {
    rawCategories,
    tagToCategoryIndices,
    categoryBuckets,
  }: Readonly<{
    categoryBuckets: Mutable<
      Map<string, Readonly<{ id: string; name: string; recipeKey?: string }>>[]
    >;
    rawCategories: readonly RawAlmanacCategory[];
    tagToCategoryIndices: ReadonlyMap<string, readonly number[]>;
  }>,
  {
    items,
    iconSpritesByItemId,
    localeNames,
    fallbackCounts,
    localizer,
  }: Readonly<{
    fallbackCounts: Readonly<Record<LocaleCode, number>>;
    iconSpritesByItemId: Mutable<ItemIconSpriteIndex>;
    items: Mutable<ItemMetadataIndex>;
    localeNames: Readonly<Record<LocaleCode, Readonly<Record<ItemId, string>>>>;
    localizer: Localizer;
  }>,
): void => {
  const { assignedIdx, matchedCategoryIndices } = matchItemCategories(item, tagToCategoryIndices);

  const categoryKey = assignedIdx === undefined ? item.topCategory : rawCategories[assignedIdx].key;
  items[item.id] = { category: categoryKey };
  iconSpritesByItemId[item.id] = item.iconSprite;
  localizeAlmanacItem(item, localizer, { fallbackCounts, localeNames });

  for (const categoryIdx of matchedCategoryIndices) {
    categoryBuckets[categoryIdx].set(item.id, {
      id: item.id,
      name: item.name,
      recipeKey: item.recipeKey,
    });
  }
};

const categorizeAlmanacItems = (
  {
    allItems,
    rawCategories,
  }: Readonly<{ allItems: readonly AlmanacItem[]; rawCategories: readonly RawAlmanacCategory[] }>,
  localizer: Localizer,
  {
    localeNames,
    fallbackCounts,
  }: Readonly<{
    fallbackCounts: Readonly<Record<LocaleCode, number>>;
    localeNames: Readonly<Record<LocaleCode, Readonly<Record<ItemId, string>>>>;
  }>,
) => {
  const tagToCategoryIndices = indexCategoryTags(rawCategories);

  const categoryBuckets: Map<string, { id: string; name: string; recipeKey?: string }>[] =
    rawCategories.map(() => new Map<string, { id: string; name: string; recipeKey?: string }>());

  const items: ItemMetadataIndex = {};
  const iconSpritesByItemId: ItemIconSpriteIndex = {};

  for (const item of allItems) {
    addCategorizedItem(
      item,
      { categoryBuckets, rawCategories, tagToCategoryIndices },
      { fallbackCounts, iconSpritesByItemId, items, localeNames, localizer },
    );
  }
  return { categoryBuckets, iconSpritesByItemId, items };
};

/**
 * The almanac's UI-defined categories, in game order. Their player-facing labels are game UI
 * strings keyed `misc_local/<key>`, or `misc_local/<other>` when the category sets `local_key`,
 * localized by {@link extractUiStrings}, not stored here.
 */
const readAlmanacCategories = (fiddle: ParsedGameData): RawAlmanacCategory[] => {
  const ui = tableAt(fiddle, "ui");
  const menus = tableAt(ui, "menus");
  const subMenus = tableAt(menus, "sub_menus");
  const almanac = tableAt(subMenus, "almanac");
  if (almanac?.categories === undefined) {
    return [];
  }

  const sourceFile = sourceFileFor(fiddle, "ui.menus.sub_menus.almanac.categories");
  const arr = expectRecordArray(almanac.categories, {
    fieldPath: "almanac.categories",
    sourcePath: sourceFile,
  });

  return arr.map((cat) => {
    const key = expectString(cat.key, {
      fieldPath: "almanac.categories.key",
      sourcePath: sourceFile,
    });
    return {
      key,
      localKey: readLocalKey(key, cat.local_key, sourceFile),
      tags: expectStringArray(cat.tags, {
        entityId: key,
        fieldPath: "tags",
        sourcePath: sourceFile,
      }),
    };
  });
};

/** `local_key` is a full l10n key (`misc_local/<key>`); only the `misc_local` namespace is expected. */
const readLocalKey = (key: string, localKey: unknown, sourceFile: string): string => {
  if (localKey === undefined) {
    return key;
  }
  if (typeof localKey !== "string" || !localKey.startsWith("misc_local/")) {
    throw new Error(
      `Almanac category "${key}" in ${sourceFile} has local_key ${JSON.stringify(localKey)}; expected "misc_local/<key>"`,
    );
  }
  return localKey.slice("misc_local/".length);
};

export { categorizeAlmanacItems, readAlmanacCategories };
export type { ItemIconSpriteIndex, ItemMetadataIndex, RawAlmanacCategory };
