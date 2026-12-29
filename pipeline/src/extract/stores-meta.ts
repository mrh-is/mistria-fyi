import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { StoreId, TrackerData } from "#lib/types/tracker-data.js";
import { lookup, recordFromKeys } from "#lib/utils/record.js";

import { childTables, tableAt } from "../data-shapes.js";
import { toStoreId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { compareStrings } from "../ordering.js";
import { KNOWN_STORES, UPGRADE_ACTIONS } from "../overrides/game-facts.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

export const extractStoresMeta = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): { localeNames: Record<LocaleCode, Record<StoreId, string>>; stores: TrackerData["stores"] } => {
  const localeNames = recordFromKeys<LocaleCode, Record<StoreId, string>>(LOCALE_CODES, () => ({}));
  const stores = tableAt(fiddle, "stores");
  if (!stores) {
    return { localeNames, stores: {} };
  }

  const result = {} as TrackerData["stores"];

  const sortedStores = childTables(stores).toSorted(([left], [right]) =>
    compareStrings(left, right),
  );
  const realStores = sortedStores.filter(([storeId]) => storeId !== "default");
  for (const [storeId, store] of realStores) {
    if (!lookup(KNOWN_STORES, storeId)) {
      throw new Error(`Unknown store "${storeId}" — add it to KNOWN_STORES in stores-meta.ts`);
    }

    const { name } = store;
    if (typeof name !== "string") {
      throw new TypeError(`Store "${storeId}" has no name in stores.toml — check data assembly`);
    }

    const upgradeAction = lookup(UPGRADE_ACTIONS, storeId);
    result[toStoreId(storeId)] = upgradeAction ? { upgradeAction } : {};
    const { values } = localizer.localizeField({
      category: "stores",
      classification: "localizable",
      englishValue: name,
      field: "name",
      id: storeId,
    });
    for (const locale of LOCALE_CODES) {
      localeNames[locale][toStoreId(storeId)] = values[locale];
    }
  }

  console.log(`  Stores: ${Object.keys(result).length}`);
  return { localeNames, stores: result };
};
