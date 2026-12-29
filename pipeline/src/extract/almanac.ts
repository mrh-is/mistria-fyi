import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  AlmanacCategory,
  AlmanacCategoryId,
  AlmanacEntry,
  ItemId,
  TrackerData,
} from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { recordFromKeys } from "#lib/utils/record.js";

import { ITEM_EXCLUSIONS } from "../acquisition/exclusions.js";
import {
  expectRecordArray,
  expectString,
  expectStringArray,
  optionalBoolean,
  optionalString,
  stringsIn,
  tableAt,
  tableEntries,
} from "../data-shapes.js";
import { PipelineDiagnostics } from "../diagnostics.js";
import { forEachItem } from "../extractor-helpers.js";
import { toAlmanacCategoryId, toItemId, toRecipeId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { compareStrings } from "../ordering.js";
import type { ItemVariantSet } from "../overrides/item-variants.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { findSameNameRowSets, resolveItemVariants } from "./item-variants.js";

/**
 * The game's `icon_sprite` name per item, keyed by item ID. Used only to locate the source PNG
 * during sprite extraction; the final `Item` in `tracker-data.json` has no icon field, since sprite
 * URLs are resolved from the item ID itself (see `src/lib/sprites/sprite-url.ts`).
 */
type ItemIconSpriteIndex = Record<string, string>;

/**
 * Extracts both named item metadata and visible almanac rows. The metadata index includes every
 * accepted named item, while the almanac contains only items assigned to a UI-defined category.
 */
type ItemMetadataIndex = Record<string, { category: string }>;

interface RawAlmanacCategory {
  key: string;
  /** The `misc_local` key of the category's label; defaults to `key` unless `local_key` overrides it. */
  localKey: string;
  tags: string[];
}

interface AlmanacItem {
  description?: string;
  iconSprite: string;
  id: string;
  name: string;
  recipeKey?: string;
  subCategory: string;
  tags: string[];
  topCategory: string;
}

const readAlmanacItemName = (
  item: Record<string, unknown>,
  {
    itemId,
    topCategory,
    subCategory,
  }: { itemId: string; subCategory: string; topCategory: string },
  namelessItems: string[],
): string | undefined => {
  const rawName = optionalString(item, "name");
  if (!hasText(rawName)) {
    namelessItems.push(`${topCategory}/${subCategory}/${itemId} (missing name)`);
    return;
  }

  if (rawName.includes("/") && !rawName.startsWith("spr_")) {
    namelessItems.push(`${topCategory}/${subCategory}/${itemId} (localization path: ${rawName})`);
    return;
  }
  return rawName;
};

const readAlmanacItem = (
  item: Record<string, unknown>,
  {
    itemId,
    topCategory,
    subCategory,
  }: { itemId: string; subCategory: string; topCategory: string },
  rawName: string,
): AlmanacItem => {
  const iconSprite = optionalString(item, "icon_sprite");
  if (!hasText(iconSprite)) {
    throw new Error(`Missing icon_sprite for item "${itemId}" in ${topCategory}/${subCategory}`);
  }

  const tags = stringsIn(item.tags);
  const recipeKey = optionalString(item, "recipe_key");

  return {
    description: typeof item.description === "string" ? item.description : undefined,
    iconSprite,
    id: itemId,
    name: rawName,
    recipeKey,
    subCategory,
    tags,
    topCategory,
  };
};

const excludeAlmanacItem = (
  {
    itemId,
    topCategory,
    subCategory,
  }: { itemId: string; subCategory: string; topCategory: string },
  chestIds: ReadonlySet<string>,
): boolean =>
  (topCategory === "other" && subCategory === "unreviewed_new_items") ||
  chestIds.has(itemId) ||
  ITEM_EXCLUSIONS.has(toItemId(itemId));

const collectAlmanacItems = (fiddle: ParsedGameData) => {
  const chestIds = buildChestIdSet(fiddle);
  const namelessItems: string[] = [];

  const allItems: AlmanacItem[] = [];

  forEachItem(fiddle, (itemId, item, { subCategory, topCategory }) => {
    if (excludeAlmanacItem({ itemId, subCategory, topCategory }, chestIds)) {
      return;
    }

    const rawName = readAlmanacItemName(item, { itemId, subCategory, topCategory }, namelessItems);
    if (rawName === undefined) {
      return;
    }

    allItems.push(readAlmanacItem(item, { itemId, subCategory, topCategory }, rawName));
  });
  return { allItems, namelessItems };
};

const indexCategoryTags = (rawCategories: RawAlmanacCategory[]): Map<string, number[]> => {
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
  chosen: { index: number; isAcquisition: boolean } | undefined,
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
  tagToCategoryIndices: Map<string, number[]>,
  matchedCategoryIndices: Set<number>,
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

const matchItemCategories = (item: AlmanacItem, tagToCategoryIndices: Map<string, number[]>) => {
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
  }: {
    fallbackCounts: Record<LocaleCode, number>;
    localeNames: Record<LocaleCode, Record<ItemId, string>>;
  },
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
  }: {
    categoryBuckets: Map<string, { id: string; name: string; recipeKey?: string }>[];
    rawCategories: RawAlmanacCategory[];
    tagToCategoryIndices: Map<string, number[]>;
  },
  {
    items,
    iconSpritesByItemId,
    localeNames,
    fallbackCounts,
    localizer,
  }: {
    fallbackCounts: Record<LocaleCode, number>;
    iconSpritesByItemId: ItemIconSpriteIndex;
    items: ItemMetadataIndex;
    localeNames: Record<LocaleCode, Record<ItemId, string>>;
    localizer: Localizer;
  },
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
  { allItems, rawCategories }: { allItems: AlmanacItem[]; rawCategories: RawAlmanacCategory[] },
  localizer: Localizer,
  {
    localeNames,
    fallbackCounts,
  }: {
    fallbackCounts: Record<LocaleCode, number>;
    localeNames: Record<LocaleCode, Record<ItemId, string>>;
  },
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

const resolveAlmanacVariants = (
  categoryEntries: { entries: ReturnType<typeof collapseColorways> }[],
  allItems: AlmanacItem[],
  reviewedVariants: readonly ItemVariantSet[],
) => {
  // A set is unique by its IDs, so one that recurs in another category is reviewed once.
  const sameNameSets = new Map(
    categoryEntries
      .flatMap(({ entries }) =>
        findSameNameRowSets(
          entries.map((entry) => ({ id: entry.itemIds[0], name: entry.sortName })),
        ),
      )
      .map((set) => [set.ids.join(","), set]),
  );
  const descriptions = Object.fromEntries(allItems.map((item) => [item.id, item.description]));
  return resolveItemVariants([...sameNameSets.values()], descriptions, reviewedVariants);
};

const finalizeAlmanacCategories = (
  {
    rawCategories,
    categoryBuckets,
  }: {
    categoryBuckets: ReturnType<typeof categorizeAlmanacItems>["categoryBuckets"];
    rawCategories: RawAlmanacCategory[];
  },
  allItems: AlmanacItem[],
  reviewedVariants: readonly ItemVariantSet[],
): TrackerData["almanac"] => {
  const categoryEntries = rawCategories.map((cat, index) => {
    const entries = collapseColorways(categoryBuckets[index]);
    entries.sort((left, right) => compareStrings(left.sortName, right.sortName));
    return { cat, entries };
  });

  const variants = resolveAlmanacVariants(categoryEntries, allItems, reviewedVariants);

  const almanac: Record<AlmanacCategoryId, AlmanacCategory> = {};

  const filledCategories = categoryEntries.filter(({ entries }) => entries.length > 0);
  for (const { cat, entries } of filledCategories) {
    almanac[toAlmanacCategoryId(cat.key)] = {
      items: entries.map(({ itemIds, recipeId }) => {
        const entry: AlmanacEntry = { itemIds };
        if (recipeId !== undefined) {
          entry.recipeId = recipeId;
        }
        const variant = variants.get(itemIds[0]);
        if (variant) {
          entry.variant = variant;
        }
        return entry;
      }),
    };
  }
  return almanac;
};

const logNamelessItems = (namelessItems: string[]): void => {
  namelessItems.sort((left, right) => compareStrings(left, right));
  if (namelessItems.length > 0) {
    console.log(`  Nameless items skipped (${namelessItems.length}):`);
    for (const path of namelessItems) {
      console.log(`    - ${path}`);
    }
  }
};

const logAlmanacCounts = (
  almanac: TrackerData["almanac"],
  namelessItems: string[],
  fallbackCounts: Record<LocaleCode, number>,
): void => {
  const totalEntries = Object.values(almanac).reduce((total, cat) => total + cat.items.length, 0);
  const totalColorways = Object.values(almanac).reduce(
    (total, cat) => total + cat.items.reduce((count, entry) => count + entry.itemIds.length, 0),
    0,
  );
  console.log(
    `  Almanac: ${Object.keys(almanac).length} categories, ${totalEntries} entries (${totalColorways} item IDs)`,
  );
  logNamelessItems(namelessItems);
  const fallbackSummary = LOCALE_CODES.map(
    (locale) => `${locale}: ${fallbackCounts[locale].toString()}`,
  ).join(", ");
  console.log(`  Item localization fallbacks: ${fallbackSummary}`);
};

const reportEmptyAlmanac = (
  diagnostics: PipelineDiagnostics,
  sharedDiagnostics: PipelineDiagnostics | undefined,
): void => {
  diagnostics.add({
    fieldPath: "ui.menus.sub_menus.almanac.categories",
    kind: "empty-almanac",
    message: "No almanac items or categories found in game data",
    targetId: "almanac",
  });
  if (!sharedDiagnostics) {
    diagnostics.validate();
  }
};

const buildAlmanac = (
  {
    fiddle,
    rawCategories,
    reviewedVariants,
  }: {
    fiddle: ParsedGameData;
    rawCategories: RawAlmanacCategory[];
    reviewedVariants: readonly ItemVariantSet[];
  },
  localizer: Localizer,
  {
    localeNames,
    fallbackCounts,
  }: {
    fallbackCounts: Record<LocaleCode, number>;
    localeNames: Record<LocaleCode, Record<ItemId, string>>;
  },
) => {
  const { allItems, namelessItems } = collectAlmanacItems(fiddle);

  const { categoryBuckets, iconSpritesByItemId, items } = categorizeAlmanacItems(
    { allItems, rawCategories },
    localizer,
    { fallbackCounts, localeNames },
  );

  const almanac = finalizeAlmanacCategories(
    { categoryBuckets, rawCategories },
    allItems,
    reviewedVariants,
  );

  logAlmanacCounts(almanac, namelessItems, fallbackCounts);
  return { almanac, iconSpritesByItemId, items, localeNames };
};

interface AlmanacExtractionContext {
  reviewedVariants?: readonly ItemVariantSet[];
  sharedDiagnostics?: PipelineDiagnostics;
}

/**
 * `reviewedVariants` names same-name rows; every such set must be in it (see
 * `resolveItemVariants`). It defaults to none, for fixtures without same-name rows.
 */
const extractAlmanac = (
  fiddle: ParsedGameData,
  localizer: Localizer,
  { sharedDiagnostics, reviewedVariants = [] }: AlmanacExtractionContext = {},
): {
  almanac: TrackerData["almanac"];
  iconSpritesByItemId: ItemIconSpriteIndex;
  items: ItemMetadataIndex;
  localeNames: Record<LocaleCode, Record<ItemId, string>>;
} => {
  const diagnostics = sharedDiagnostics ?? new PipelineDiagnostics();
  const localeNames = recordFromKeys<LocaleCode, Record<ItemId, string>>(LOCALE_CODES, () => ({}));
  const fallbackCounts = recordFromKeys<LocaleCode, number>(LOCALE_CODES, () => 0);
  const emptyResult = {
    almanac: {},
    iconSpritesByItemId: {},
    items: {},
    localeNames,
  };

  const rawCategories = readAlmanacCategories(fiddle);
  if (!tableAt(fiddle, "items") || rawCategories.length === 0) {
    reportEmptyAlmanac(diagnostics, sharedDiagnostics);
    return emptyResult;
  }

  return buildAlmanac({ fiddle, rawCategories, reviewedVariants }, localizer, {
    fallbackCounts,
    localeNames,
  });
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

const buildChestIdSet = (fiddle: ParsedGameData): Set<string> => {
  const fish = tableAt(fiddle, "fish");
  if (!fish) {
    return new Set();
  }

  const ids = new Set<string>();
  for (const [, data] of tableEntries(fish)) {
    if (optionalBoolean(data, "is_chest") === true) {
      const itemId = optionalString(data, "item") ?? "";
      if (itemId) {
        ids.add(itemId);
      }
    }
  }
  return ids;
};

/**
 * Collapses items that share a recipe into single almanac entries, as the game's `AlmanacMenu`
 * does: one entry per `recipe_key`, which defaults to the item's own ID. Members may have different
 * names (a single & double bed share one recipe). The canonical ID is the alphabetically-first
 * member, and the entry sorts by that member's English name.
 */
const collapseColorways = (
  bucket: Map<string, { id: string; name: string; recipeKey?: string }>,
): ({ sortName: string } & AlmanacEntry)[] => {
  const groups = new Map<string, { id: string; name: string }[]>();
  const recipeKeys = new Set<string>();

  for (const [id, entry] of bucket) {
    if (hasText(entry.recipeKey)) {
      recipeKeys.add(entry.recipeKey);
    }
    const groupKey = entry.recipeKey ?? id;
    const members = groups.get(groupKey) ?? [];
    members.push({ id, name: entry.name });
    groups.set(groupKey, members);
  }

  return [...groups].map(([groupKey, members]) => {
    members.sort((left, right) => compareStrings(left.id, right.id));
    const entry: { sortName: string } & AlmanacEntry = {
      itemIds: members.map(({ id }) => toItemId(id)),
      sortName: members[0].name,
    };
    if (recipeKeys.has(groupKey)) {
      entry.recipeId = toRecipeId(groupKey);
    }
    return entry;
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

export { extractAlmanac, readAlmanacCategories };
export type { ItemIconSpriteIndex, ItemMetadataIndex, RawAlmanacCategory };
