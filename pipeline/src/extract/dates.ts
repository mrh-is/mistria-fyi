import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { DateId, VillagerDate } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Mutable, Stateful } from "#lib/utils/mutable.js";
import { recordFromKeys } from "#lib/utils/record.js";

import { optionalString, tableAt, tableEntries } from "../data-shapes.js";
import { forEachItem } from "../extractor-helpers.js";
import { toDateId, toItemId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

const readDateFields = (
  id: string,
  date: ReturnType<typeof tableEntries>[number][1],
  unlockItems: ReadonlyMap<string, string>,
) => {
  const name = optionalString(date, "name");
  if (!hasText(name)) {
    throw new Error(`Date "${id}" is missing a name`);
  }

  const unlockItemId = unlockItems.get(id);
  if (!hasText(unlockItemId)) {
    throw new Error(`Date "${id}" has no matching date_unlock item in fiddle.items`);
  }
  return { name, unlockItemId };
};

const addDate = (
  [id, date]: ReturnType<typeof tableEntries>[number],
  {
    localizer,
    unlockItems,
  }: Readonly<{ localizer: Localizer; unlockItems: ReadonlyMap<string, string> }>,
  {
    result,
    localeNames,
  }: Readonly<{
    localeNames: Mutable<Record<LocaleCode, Record<DateId, string>>>;
    result: Stateful<Record<DateId, VillagerDate>>;
  }>,
): void => {
  const { name, unlockItemId } = readDateFields(id, date, unlockItems);
  result[toDateId(id)] = {
    sources: [{ itemId: toItemId(unlockItemId), type: "date_inspiration" }],
  };
  const { values } = localizer.localizeField({
    category: "dates",
    classification: "localizable",
    englishValue: name,
    field: "name",
    id,
  });
  for (const locale of LOCALE_CODES) {
    localeNames[locale][toDateId(id)] = values[locale];
  }
};

const extractDates = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): {
  dates: Record<DateId, VillagerDate>;
  localeNames: Record<LocaleCode, Record<DateId, string>>;
} => {
  const localeNames = recordFromKeys<LocaleCode, Record<DateId, string>>(LOCALE_CODES, () => ({}));
  const dates = tableAt(fiddle, "dates");
  if (!dates) {
    return { dates: {}, localeNames };
  }

  const unlockItems = buildDateUnlockMap(fiddle);

  const result: Record<DateId, VillagerDate> = {};

  for (const [id, date] of tableEntries(dates).filter(([, entry]) => entry.unlisted !== true)) {
    addDate([id, date], { localizer, unlockItems }, { localeNames, result });
  }

  console.log(`  Dates: ${Object.keys(result).length}`);
  return { dates: result, localeNames };
};

const buildDateUnlockMap = (fiddle: ParsedGameData): Map<string, string> => {
  const map = new Map<string, string>();
  forEachItem(fiddle, (itemId, item) => {
    const dateUnlock = optionalString(item, "date_unlock");
    if (hasText(dateUnlock)) {
      map.set(dateUnlock, itemId);
    }
  });
  return map;
};

export { extractDates };
