import type { CraftingStationId, ItemId, RecipeId, TrackerData } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordKeys } from "#lib/utils/record.js";

import {
  expectRecord,
  expectRecordArray,
  expectStringArray,
  stringsIn,
  tableAt,
} from "../data-shapes.js";
import { forEachItem } from "../extractor-helpers.js";
import { toQuestId } from "../ids.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

/** The kitchen ranks & tiers its recipe lists cover, counting from 1. */
const KITCHEN_RANKS = Array.from({ length: 5 }, (_value, index) => index + 1);
const KITCHEN_TIERS = Array.from({ length: 3 }, (_value, index) => index + 1);

const STATION_MENUS = {
  blacksmithing: "blacksmithing",
  dragon_forge: "dragon_forging",
  kitchen: "cooking",
  mill: "milling",
  stone_refinery: "refining",
  woodcrafting: "woodcrafting",
} satisfies Record<CraftingStationId, string>;

const CRAFTING_STATIONS = {
  blacksmithing: {},
  dragon_forge: { unlockQuestId: toQuestId("find_the_magic_key") },
  kitchen: {},
  mill: {},
  stone_refinery: { unlockQuestId: toQuestId("stone_refinery") },
  woodcrafting: {},
} satisfies Required<TrackerData["stations"]>;

/** Full extraction requires the shipped station definitions. */
const requireCraftingMenus = (fiddle: ParsedGameData): void => {
  for (const menu of Object.values(STATION_MENUS)) {
    sourceFileFor(fiddle, `ui.crafting.${menu}`);
  }
};

const assignRecipeStations = (
  fiddle: ParsedGameData,
  recipeMemberItems: ReadonlyMap<RecipeId, readonly ItemId[]>,
): Map<RecipeId, CraftingStationId> => {
  const menus = recordKeys(STATION_MENUS).map((stationId) => ({
    products: craftingMenuProducts(fiddle, STATION_MENUS[stationId]),
    stationId,
  }));
  const stationByRecipe = new Map<RecipeId, CraftingStationId>();
  for (const [recipeId, itemIds] of recipeMemberItems) {
    const matches = menus.filter(({ products }) =>
      itemIds.some((id) => products?.has(id) === true),
    );
    if (matches.length !== 1) {
      throw new Error(
        `Recipe "${recipeId}" must have exactly one station, found: ${matches.map(({ stationId }) => stationId).join(", ") || "none"}`,
      );
    }
    stationByRecipe.set(recipeId, matches[0].stationId);
  }
  return stationByRecipe;
};

const collectCraftingMenuEntries = (
  fiddle: ParsedGameData,
  stationMenus: readonly (readonly [string, unknown])[],
  { products, tags }: Readonly<{ products: Mutable<Set<string>>; tags: Mutable<Set<string>> }>,
): void => {
  for (const [name, menu] of stationMenus) {
    const sourcePath = sourceFileFor(fiddle, `ui.crafting.${name}`);
    const { categories } = expectRecord(menu, { fieldPath: name, sourcePath });
    for (const category of expectRecordArray(categories, {
      fieldPath: "categories",
      sourcePath,
    })) {
      for (const subcategory of expectRecordArray(category.sub_categories, {
        fieldPath: "categories.sub_categories",
        sourcePath,
      })) {
        for (const id of expectStringArray(subcategory.manual_order ?? [], {
          fieldPath: "manual_order",
          sourcePath,
        })) {
          products.add(id);
        }
        for (const tag of expectStringArray(subcategory.tags ?? [], {
          fieldPath: "tags",
          sourcePath,
        })) {
          tags.add(tag);
        }
      }
    }
  }
};

/** Mirrors the item selection in CraftingMenu.gml. Partial fiddles can omit the menu data. */
const craftingMenuProducts = (
  fiddle: ParsedGameData,
  station?: string,
): Set<string> | undefined => {
  const ui = tableAt(fiddle, "ui");
  if (ui?.crafting === undefined) {
    return undefined;
  }

  const products = new Set<string>();
  const tags = new Set<string>();
  const menus = expectRecord(ui.crafting, { fieldPath: "crafting", sourcePath: "ui/crafting/" });
  const stationMenus = Object.entries(menus).filter(
    ([name]) => name !== "layout" && (station === undefined || name === station),
  );
  collectCraftingMenuEntries(fiddle, stationMenus, { products, tags });

  forEachItem(fiddle, (id, item) => {
    if (!Array.isArray(item.recipe)) {
      return;
    }
    const itemTags = stringsIn(item.tags);
    // The kitchen adds separate rank and tier lists after loading its TOML menu.
    const inKitchen =
      (station === undefined || station === "cooking") &&
      Object.hasOwn(menus, "cooking") &&
      (KITCHEN_RANKS.some((rank) => rank === item.stars) ||
        KITCHEN_TIERS.some((tier) => tier === item.kitchen_tier_requirement));
    if (inKitchen || itemTags.some((tag) => tags.has(tag))) {
      products.add(id);
    }
  });

  return products;
};

export { assignRecipeStations, CRAFTING_STATIONS, craftingMenuProducts, requireCraftingMenus };
