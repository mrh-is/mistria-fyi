import type { MinesBiomeId, QuestId, QuestType } from "#lib/types/tracker-data.js";
import { isRecord } from "#lib/utils/record.js";

import { optionalString, tableAt } from "./data-shapes.js";
import { toMinesBiomeId, toQuestId } from "./ids.js";
import { compareStrings } from "./ordering.js";
import type { ParsedGameData } from "./parse/parse-fiddle.js";

/**
 * The six TOML quest-group keys tracked in the UI.
 * Request-board and registry siblings are intentionally excluded.
 */
export const TRACKED_QUEST_GROUPS = [
  "story_quests",
  "heart_quests",
  "fetch_quests",
  "crown_quests",
  "stillwell_challenges",
  "tali_challenges",
] as const;

export type TrackedQuestGroup = (typeof TRACKED_QUEST_GROUPS)[number];

export const QUEST_TYPE_BY_GROUP: Record<TrackedQuestGroup, QuestType> = {
  crown_quests: "crown",
  fetch_quests: "fetch",
  heart_quests: "heart",
  stillwell_challenges: "mission",
  story_quests: "story",
  tali_challenges: "cooking",
};

export const buildQuestTypeIndex = (fiddle: ParsedGameData): Map<QuestId, QuestType> => {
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

/**
 * Iterates every non-default, non-null, object item record in the full
 * `items[topCategory][subCategory][itemId]` hierarchy.
 *
 * Structural guards applied:
 * - absent `fiddle.items` root → no callbacks;
 * - `default` entries are skipped;
 * - null or non-object records are skipped.
 */
export const forEachItem = (
  fiddle: ParsedGameData,
  onItem: (
    itemId: string,
    item: Record<string, unknown>,
    topCategory: string,
    subCategory: string,
  ) => void,
): void => {
  const items = tableAt(fiddle, "items");
  if (!items) {
    return;
  }

  for (const [topCat, subCategories] of Object.entries(items)) {
    if (!isRecord(subCategories)) {
      continue;
    }
    for (const [subCat, categoryItems] of Object.entries(subCategories)) {
      if (!isRecord(categoryItems)) {
        continue;
      }
      for (const [itemId, item] of Object.entries(categoryItems)) {
        if (itemId === "default" || !isRecord(item)) {
          continue;
        }
        onItem(itemId, item, topCat, subCat);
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
 * - missing or non-object group entries are skipped;
 * - `default` entries are skipped;
 * - null or non-object quest records are skipped.
 */
export const forEachQuest = <Group extends string>(
  fiddle: ParsedGameData,
  questGroups: readonly Group[],
  onQuest: (questType: Group, questId: string, quest: Record<string, unknown>) => void,
): void => {
  const quests = tableAt(fiddle, "quests");
  if (!quests) {
    return;
  }

  for (const questType of questGroups) {
    const questGroup = quests[questType];
    if (!isRecord(questGroup)) {
      continue;
    }

    for (const [questId, quest] of Object.entries(questGroup)) {
      if (questId === "default" || !isRecord(quest)) {
        continue;
      }
      onQuest(questType, questId, quest);
    }
  }
};

/**
 * Progress of a depth-first resolution keyed by name or path. An absent entry is unvisited;
 * reaching a `visiting` entry again means a dependency cycle.
 */
export type ResolutionState = "resolved" | "visiting";

/** Appends `value` to the list under `key`, creating the list on first use. */
export const appendToMultimap = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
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
export const firstRequiredItemId = (
  questId: string,
  quest: Record<string, unknown>,
): string | undefined => {
  const stages = Array.isArray(quest.stages) ? (quest.stages as unknown[]) : [];
  for (const [index, stage] of stages.entries()) {
    if (!isRecord(stage)) {
      continue;
    }
    const { requirements } = stage;
    if (!isRecord(requirements)) {
      continue;
    }
    const hasItem = requirements.has_item;
    if (hasItem === undefined) {
      continue;
    }
    return firstItemIdIn(hasItem, `quest "${questId}" stage ${index} has_item`);
  }
  return undefined;
};

/**
 * Iterates every stock entry of every non-default store category: `constant_stock`, then each
 * `seasonal` list (with its season key), then `random_stock`. Entries are passed through untouched;
 * they may be item-ID strings or tables.
 */
export const forEachStockEntry = (
  fiddle: ParsedGameData,
  onEntry: (storeId: string, entry: unknown, season: string | undefined) => void,
): void => {
  const stores = tableAt(fiddle, "stores");
  if (!stores) {
    return;
  }

  for (const [storeId, store] of Object.entries(stores)) {
    if (storeId === "default" || !isRecord(store)) {
      continue;
    }
    const categories = Array.isArray(store.categories) ? (store.categories as unknown[]) : [];

    for (const category of categories) {
      if (!isRecord(category)) {
        continue;
      }

      if (Array.isArray(category.constant_stock)) {
        for (const entry of category.constant_stock as unknown[]) {
          onEntry(storeId, entry, undefined);
        }
      }
      const seasonal = tableAt(category, "seasonal");
      if (seasonal) {
        for (const [season, entries] of Object.entries(seasonal)) {
          if (!Array.isArray(entries)) {
            continue;
          }
          for (const entry of entries as unknown[]) {
            onEntry(storeId, entry, season);
          }
        }
      }
      if (Array.isArray(category.random_stock)) {
        for (const entry of category.random_stock as unknown[]) {
          onEntry(storeId, entry, undefined);
        }
      }
    }
  }
};

/**
 * A Mines biome’s ID, derived from its English name ("The Tide Caverns" becomes `tide_caverns`).
 * The game data has no native biome key, so every caller must share this one derivation.
 */
export const minesBiomeId = (name: string): MinesBiomeId =>
  toMinesBiomeId(
    name
      .replace(/^The\s+/iu, "")
      .toLowerCase()
      .replaceAll(/\s+/gu, "_"),
  );

/** The recipe a scroll entry teaches: `recipe_scroll`, falling back to `crafting_scroll`. */
export const scrollTargetOf = (entry: Record<string, unknown>): string | undefined =>
  optionalString(entry, "recipe_scroll") ?? optionalString(entry, "crafting_scroll");

/** A snake_case id as English words ("fruit_tree" becomes "Fruit Tree"), for ids with no game name. */
export const titleCase = (key: string): string =>
  key
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

/** Reads `string | table | table[]`, one level deep; any other shape is unexpected data. */
const firstItemIdIn = (hasItem: unknown, context: string): string => {
  if (typeof hasItem === "string" && hasItem.length > 0) {
    return hasItem;
  }
  if (isTable(hasItem)) {
    return firstTableKey(hasItem, context);
  }
  if (Array.isArray(hasItem)) {
    const entries = hasItem as unknown[];
    const first: unknown = entries[0];
    if (!isTable(first) || !entries.every((entry) => isTable(entry))) {
      throw new TypeError(`Expected ${context} to be a non-empty array of tables`);
    }
    for (const entry of entries) {
      firstTableKey(entry, context);
    }
    return firstTableKey(first, context);
  }
  throw new TypeError(`Expected ${context} to be an item ID, a table, or an array of tables`);
};

const firstTableKey = (table: Record<string, unknown>, context: string): string => {
  const first = Object.keys(table).at(0);
  if (first === undefined) {
    throw new TypeError(`Expected ${context} to name an item`);
  }
  return first;
};

const isTable = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
