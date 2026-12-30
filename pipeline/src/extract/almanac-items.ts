import { hasText } from "#lib/utils/has-text.js";
import type { Mutable } from "#lib/utils/mutable.js";

import { ITEM_EXCLUSIONS } from "../acquisition/exclusions.js";
import {
  optionalBoolean,
  optionalString,
  stringsIn,
  tableAt,
  tableEntries,
} from "../data-shapes.js";
import { forEachItem } from "../extractor-helpers.js";
import { toItemId } from "../ids.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

interface AlmanacItem {
  readonly description?: string;
  readonly iconSprite: string;
  readonly id: string;
  readonly name: string;
  readonly recipeKey?: string;
  readonly subCategory: string;
  readonly tags: readonly string[];
  readonly topCategory: string;
}

const readAlmanacItemName = (
  item: Readonly<Record<string, unknown>>,
  {
    itemId,
    topCategory,
    subCategory,
  }: Readonly<{ itemId: string; subCategory: string; topCategory: string }>,
  namelessItems: Mutable<string[]>,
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
  item: Readonly<Record<string, unknown>>,
  {
    itemId,
    topCategory,
    subCategory,
  }: Readonly<{ itemId: string; subCategory: string; topCategory: string }>,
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
  }: Readonly<{ itemId: string; subCategory: string; topCategory: string }>,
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

export { collectAlmanacItems };
export type { AlmanacItem };
