import type { LocaleCode } from "#lib/types/locale.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type {
  AlmanacCategory,
  AlmanacCategoryId,
  AlmanacEntry,
  ItemId,
  TrackerData,
} from "#lib/types/tracker-data.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import { tableAt } from "../data-shapes.js";
import { PipelineDiagnostics } from "../diagnostics.js";
import { toAlmanacCategoryId, toItemId, toRecipeId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { compareStrings } from "../ordering.js";
import type { ItemVariantSet } from "../overrides/item-variants.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";
import { categorizeAlmanacItems, readAlmanacCategories } from "./almanac-categories.js";
import type {
  ItemIconSpriteIndex,
  ItemMetadataIndex,
  RawAlmanacCategory,
} from "./almanac-categories.js";
import type { AlmanacItem } from "./almanac-items.js";
import { collectAlmanacItems } from "./almanac-items.js";
import { findSameNameRowSets, resolveItemVariants } from "./item-variants.js";

const resolveAlmanacVariants = (
  categoryEntries: readonly Readonly<{ entries: ReturnType<typeof collapseColorways> }>[],
  allItems: readonly AlmanacItem[],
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
  }: Readonly<{
    categoryBuckets: DeepReadonly<ReturnType<typeof categorizeAlmanacItems>["categoryBuckets"]>;
    rawCategories: readonly RawAlmanacCategory[];
  }>,
  allItems: readonly AlmanacItem[],
  reviewedVariants: readonly ItemVariantSet[],
): TrackerData["almanac"] => {
  const categoryEntries = rawCategories.map((cat, index) => {
    const entries = collapseColorways(categoryBuckets[index]).toSorted((left, right) =>
      compareStrings(left.sortName, right.sortName),
    );
    return { cat, entries };
  });

  const variants = resolveAlmanacVariants(categoryEntries, allItems, reviewedVariants);

  const almanac: Record<AlmanacCategoryId, AlmanacCategory> = {};

  const filledCategories = categoryEntries.filter(({ entries }) => entries.length > 0);
  for (const { cat, entries } of filledCategories) {
    almanac[toAlmanacCategoryId(cat.key)] = {
      items: entries.map(({ itemIds, recipeId }) => {
        const entry: Stateful<AlmanacEntry> = { itemIds };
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

const logNamelessItems = (namelessItems: readonly string[]): void => {
  if (namelessItems.length > 0) {
    console.log(`  Nameless items skipped (${namelessItems.length}):`);
    for (const path of namelessItems.toSorted(compareStrings)) {
      console.log(`    - ${path}`);
    }
  }
};

const logAlmanacCounts = (
  almanac: TrackerData["almanac"],
  namelessItems: readonly string[],
  fallbackCounts: Readonly<Record<LocaleCode, number>>,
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
  diagnostics: Stateful<PipelineDiagnostics>,
  sharedDiagnostics: Stateful<PipelineDiagnostics> | undefined,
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
  }: Readonly<{
    fiddle: ParsedGameData;
    rawCategories: readonly RawAlmanacCategory[];
    reviewedVariants: readonly ItemVariantSet[];
  }>,
  localizer: Localizer,
  {
    localeNames,
    fallbackCounts,
  }: Readonly<{
    fallbackCounts: Readonly<Record<LocaleCode, number>>;
    localeNames: Readonly<Record<LocaleCode, Readonly<Record<ItemId, string>>>>;
  }>,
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
  readonly reviewedVariants?: readonly ItemVariantSet[];
  readonly sharedDiagnostics?: Stateful<PipelineDiagnostics>;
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
 * Collapses items that share a recipe into single almanac entries, as the game's `AlmanacMenu`
 * does: one entry per `recipe_key`, which defaults to the item's own ID. Members may have different
 * names (a single & double bed share one recipe). The canonical ID is the alphabetically-first
 * member, and the entry sorts by that member's English name.
 */
const collapseColorways = (
  bucket: ReadonlyMap<string, Readonly<{ id: string; name: string; recipeKey?: string }>>,
): readonly Readonly<{ sortName: string } & AlmanacEntry>[] => {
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
    const entry: Mutable<{ sortName: string } & AlmanacEntry> = {
      itemIds: members.map(({ id }) => toItemId(id)),
      sortName: members[0].name,
    };
    if (recipeKeys.has(groupKey)) {
      entry.recipeId = toRecipeId(groupKey);
    }
    return entry;
  });
};

export { extractAlmanac };
