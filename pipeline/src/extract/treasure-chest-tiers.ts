import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { TreasureChestTier, TreasureChestTierId } from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import { tableAt } from "../data-shapes.js";
import { toTreasureChestTierId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { compareStrings } from "../ordering.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

/**
 * Tiers whose chest isn't a `fish/misc/treasure_box_<tier>` item. The `abyss` table fills the
 * Abyssal Chest the Abyssal Ascendence perk lets you fish up.
 */
const REVIEWED_TIER_ITEMS: Partial<Record<string, { category: string; itemId: string }>> = {
  abyss: { category: "other/misc", itemId: "abyssal_chest" },
};

const readTierItem = (items: ReturnType<typeof tableAt>, tier: string) => {
  const { category, itemId: itemKey } = REVIEWED_TIER_ITEMS[tier] ?? {
    category: "fish/misc",
    itemId: `treasure_box_${tier}`,
  };
  const [top, sub] = category.split("/");
  const name = tableAt(items, top, sub, itemKey)?.name;
  if (typeof name !== "string" || name === "") {
    throw new Error(
      `Chest tier "${tier}" has no item "${category}/${itemKey}" — add it to REVIEWED_TIER_ITEMS`,
    );
  }
  return { category, itemKey, name };
};

const addTier = (
  tier: string,
  { items, localizer }: Readonly<{ items: ReturnType<typeof tableAt>; localizer: Localizer }>,
  {
    result,
    localeNames,
  }: Readonly<{
    localeNames: Mutable<Record<LocaleCode, Record<TreasureChestTierId, string>>>;
    result: Mutable<Record<TreasureChestTierId, TreasureChestTier>>;
  }>,
): void => {
  const { category, itemKey, name } = readTierItem(items, tier);

  const tierId = toTreasureChestTierId(tier);
  result[tierId] = {};
  const { values } = localizer.localizeField({
    category: `items/${category}`,
    classification: "localizable",
    englishValue: name,
    field: "name",
    id: itemKey,
  });
  for (const locale of LOCALE_CODES) {
    localeNames[locale][tierId] = values[locale];
  }
};

export const extractTreasureChestTiers = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): {
  localeNames: Record<LocaleCode, Record<TreasureChestTierId, string>>;
  tiers: Record<TreasureChestTierId, TreasureChestTier>;
} => {
  const localeNames = recordFromKeys<LocaleCode, Record<TreasureChestTierId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  const chestTables = tableAt(tableAt(fiddle, "fishing"), "chest_tables");
  if (!chestTables) {
    return { localeNames, tiers: {} };
  }

  const items = tableAt(fiddle, "items");

  const result: Record<TreasureChestTierId, TreasureChestTier> = {};

  for (const tier of Object.keys(chestTables).toSorted(compareStrings)) {
    addTier(tier, { items, localizer }, { localeNames, result });
  }

  console.log(`  Treasure chest tiers: ${Object.keys(result).length}`);
  return { localeNames, tiers: result };
};
