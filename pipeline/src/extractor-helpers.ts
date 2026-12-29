import type { MinesBiomeId, QuestId, QuestType } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import {
  childTables,
  expectArray,
  expectNonEmptyString,
  expectRecord,
  expectRecordArray,
  optionalField,
  tableAt,
} from "./data-shapes.js";
import { toMinesBiomeId, toQuestId } from "./ids.js";
import { compareStrings } from "./ordering.js";
import type { ParsedGameData } from "./parse/parse-fiddle.js";

/**
 * The six TOML quest-group keys tracked in the UI.
 * Request-board and registry siblings are intentionally excluded.
 */
const TRACKED_QUEST_GROUPS = [
  "story_quests",
  "heart_quests",
  "fetch_quests",
  "crown_quests",
  "stillwell_challenges",
  "tali_challenges",
] as const;

type TrackedQuestGroup = (typeof TRACKED_QUEST_GROUPS)[number];

const QUEST_TYPE_BY_GROUP: Record<TrackedQuestGroup, QuestType> = {
  crown_quests: "crown",
  fetch_quests: "fetch",
  heart_quests: "heart",
  stillwell_challenges: "mission",
  story_quests: "story",
  tali_challenges: "cooking",
};

const buildQuestTypeIndex = (fiddle: ParsedGameData): ReadonlyMap<QuestId, QuestType> => {
  const entries = new Map<QuestId, QuestType>();

  forEachQuest(fiddle, TRACKED_QUEST_GROUPS, (nativeGroup, questId) => {
    const questType = QUEST_TYPE_BY_GROUP[nativeGroup];
    const typedQuestId = toQuestId(questId);
    const existing = entries.get(typedQuestId);
    if (existing && existing !== questType) {
      throw new Error(`Quest "${questId}" appears in both ${existing} and ${questType} groups`);
    }
    entries.set(typedQuestId, questType);
  });

  return new Map([...entries].toSorted(([left], [right]) => compareStrings(left, right)));
};

interface ItemCategoryPath {
  readonly subCategory: string;
  readonly topCategory: string;
}

/**
 * Iterates every non-default, non-null, object item record in the full
 * `items[topCategory][subCategory][itemId]` hierarchy.
 *
 * Structural guards applied:
 * - absent `fiddle.items` root → no callbacks;
 * - `default` entries are skipped;
 * - null or non-object records are skipped;
 * - an array in place of a table throws.
 */
const forEachItem = (
  fiddle: ParsedGameData,
  onItem: (
    itemId: string,
    item: Readonly<Record<string, unknown>>,
    categoryPath: ItemCategoryPath,
  ) => void,
): void => {
  const items = tableAt(fiddle, "items");
  if (!items) {
    return;
  }

  for (const [topCat, subCategories] of childTables(items)) {
    for (const [subCat, categoryItems] of childTables(subCategories)) {
      const realItems = childTables(categoryItems).filter(([itemId]) => itemId !== "default");
      for (const [itemId, item] of realItems) {
        onItem(itemId, item, { subCategory: subCat, topCategory: topCat });
      }
    }
  }
};

/**
 * Iterates every non-default, non-null, object quest record across the provided
 * quest-group keys (e.g. a subset of TRACKED_QUEST_GROUPS).
 *
 * Structural guards applied:
 * - absent `fiddle.quests` root → no callbacks;
 * - missing groups are skipped, and a group that isn't a table throws;
 * - `default` entries are skipped;
 * - null or non-object quest records are skipped;
 * - an array in place of a quest record throws.
 */
const forEachQuest = <Group extends string>(
  fiddle: ParsedGameData,
  questGroups: readonly Group[],
  onQuest: (questType: Group, questId: string, quest: Readonly<Record<string, unknown>>) => void,
): void => {
  const quests = tableAt(fiddle, "quests");
  if (!quests) {
    return;
  }

  for (const questType of questGroups) {
    const realQuests = childTables(optionalField(quests, questType, expectRecord) ?? {}).filter(
      ([questId]) => questId !== "default",
    );
    for (const [questId, quest] of realQuests) {
      onQuest(questType, questId, quest);
    }
  }
};

/**
 * Progress of a depth-first resolution keyed by name or path. An absent entry is unvisited;
 * reaching a `visiting` entry again means a dependency cycle.
 */
type ResolutionState = "resolved" | "visiting";

/** Appends `value` to the list under `key`, creating the list on first use. */
const appendToMultimap = <Key, Value>(
  map: Mutable<Map<Key, Value[]>>,
  key: Key,
  value: Value,
): void => {
  const values = map.get(key);
  if (values) {
    values.push(value);
  } else {
    map.set(key, [value]);
  }
};

/**
 * The item ID the first `has_item` requirement in a quest’s stages names. `has_item` must be an
 * item ID, an `{ itemId = count }` table, or a non-empty array of such tables (whose first wins);
 * any other shape, including an empty table or array, throws rather than guessing.
 */
const firstRequiredItemId = (
  questId: string,
  quest: Readonly<Record<string, unknown>>,
): string | undefined => {
  const stages = Array.isArray(quest.stages) ? (quest.stages as unknown[]) : [];
  const itemRequirements = stages.map((stage) =>
    isRecord(stage) && isRecord(stage.requirements) ? stage.requirements.has_item : undefined,
  );
  const index = itemRequirements.findIndex((hasItem) => hasItem !== undefined);
  return index === -1
    ? undefined
    : firstItemIdIn(itemRequirements[index], `quest "${questId}" stage ${index} has_item`);
};

const forEachCategoryStockEntry = (
  storeId: string,
  category: Readonly<Record<string, unknown>>,
  onEntry: (storeId: string, entry: unknown, season: string | undefined) => void,
): void => {
  for (const entry of optionalField(category, "constant_stock", expectArray) ?? []) {
    onEntry(storeId, entry, undefined);
  }
  const seasonal = tableAt(category, "seasonal");
  for (const season of Object.keys(seasonal ?? {})) {
    for (const entry of optionalField(seasonal, season, expectArray) ?? []) {
      onEntry(storeId, entry, season);
    }
  }
  for (const entry of optionalField(category, "random_stock", expectArray) ?? []) {
    onEntry(storeId, entry, undefined);
  }
};

/**
 * Iterates every stock entry of every non-default store category: `constant_stock`, then each
 * `seasonal` list (with its season key), then `random_stock`. Entries are passed through untouched;
 * they may be item-ID strings or tables. A stock list that isn't an array throws.
 */
const forEachStockEntry = (
  fiddle: ParsedGameData,
  onEntry: (storeId: string, entry: unknown, season: string | undefined) => void,
): void => {
  const stores = tableAt(fiddle, "stores");
  if (!stores) {
    return;
  }

  const realStores = childTables(stores).filter(([storeId]) => storeId !== "default");
  for (const [storeId, store] of realStores) {
    for (const category of optionalField(store, "categories", expectRecordArray) ?? []) {
      forEachCategoryStockEntry(storeId, category, onEntry);
    }
  }
};

/**
 * A Mines biome’s ID, derived from its English name ("The Tide Caverns" becomes `tide_caverns`).
 * The game data has no native biome key, so every caller must share this one derivation.
 */
const minesBiomeId = (name: string): MinesBiomeId =>
  toMinesBiomeId(
    name
      .replace(/^The\s+/iu, "")
      .toLowerCase()
      .replaceAll(/\s+/gu, "_"),
  );

/**
 * The recipe a scroll entry teaches: `recipe_scroll`, falling back to `crafting_scroll`. An empty or
 * non-text value throws.
 */
const scrollTargetOf = (entry: Readonly<Record<string, unknown>>): string | undefined =>
  optionalField(entry, "recipe_scroll", expectNonEmptyString) ??
  optionalField(entry, "crafting_scroll", expectNonEmptyString);

/** A snake_case id as English words ("fruit_tree" becomes "Fruit Tree"), for ids with no game name. */
const titleCase = (key: string): string =>
  key
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

const firstItemIdFromTables = (entries: readonly unknown[], context: string): string => {
  const first: unknown = entries[0];
  if (!isTable(first) || !entries.every((entry) => isTable(entry))) {
    throw new TypeError(`Expected ${context} to be a non-empty array of tables`);
  }
  for (const entry of entries) {
    firstTableKey(entry, context);
  }
  return firstTableKey(first, context);
};

/** Reads `string | table | table[]`, one level deep; any other shape is unexpected data. */
const firstItemIdIn = (hasItem: unknown, context: string): string => {
  if (typeof hasItem === "string" && hasItem.length > 0) {
    return hasItem;
  }
  if (isTable(hasItem)) {
    return firstTableKey(hasItem, context);
  }
  if (Array.isArray(hasItem)) {
    return firstItemIdFromTables(hasItem, context);
  }
  throw new TypeError(`Expected ${context} to be an item ID, a table, or an array of tables`);
};

const firstTableKey = (table: Readonly<Record<string, unknown>>, context: string): string => {
  const first = Object.keys(table).at(0);
  if (first === undefined) {
    throw new TypeError(`Expected ${context} to name an item`);
  }
  return first;
};

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export {
  appendToMultimap,
  buildQuestTypeIndex,
  firstRequiredItemId,
  forEachItem,
  forEachQuest,
  forEachStockEntry,
  minesBiomeId,
  QUEST_TYPE_BY_GROUP,
  scrollTargetOf,
  titleCase,
  TRACKED_QUEST_GROUPS,
};
export type { ResolutionState, TrackedQuestGroup };
