import { DAYS_PER_SEASON } from "#lib/engine/game-calendar.js";
import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import { SEASONS } from "#lib/types/tracker-data.js";
import type { FestivalId, Season, TrackerData } from "#lib/types/tracker-data.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { isRecord, recordFromKeys } from "#lib/utils/record.js";
import { hasMember } from "#lib/utils/set.js";

import { childTables, tableAt } from "../data-shapes.js";
import { toFestivalId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { compareStrings } from "../ordering.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

const VALID_SEASONS = new Set<Season>(SEASONS);

const readFestivalDate = (festivalId: string, dateObj: unknown) => {
  if (!isRecord(dateObj)) {
    throw new Error(`Festival "${festivalId}" has no valid date`);
  }
  const { day, season } = dateObj;
  if (
    typeof day !== "number" ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > DAYS_PER_SEASON ||
    typeof season !== "string" ||
    !hasMember(VALID_SEASONS, season)
  ) {
    throw new Error(`Festival "${festivalId}" has no valid date`);
  }
  return { day, season };
};

const extractFestivals = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): {
  festivals: TrackerData["festivals"];
  localeNames: Record<LocaleCode, Record<FestivalId, string>>;
} => {
  const localeNames = recordFromKeys<LocaleCode, Record<FestivalId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  const festivals = tableAt(fiddle, "festivals");
  if (!festivals) {
    return { festivals: {}, localeNames };
  }

  const result: Stateful<TrackerData["festivals"]> = {};
  const addFestival = (festivalId: string, festival: Readonly<Record<string, unknown>>): void => {
    const { name } = festival;
    if (festivalId === "default" || typeof name !== "string") {
      return;
    }

    const date = readFestivalDate(festivalId, festival.date);
    result[toFestivalId(festivalId)] = { date };
    const { values } = localizer.localizeField({
      category: "festivals",
      classification: "localizable",
      englishValue: name,
      field: "name",
      id: festivalId,
    });
    for (const locale of LOCALE_CODES) {
      localeNames[locale][toFestivalId(festivalId)] = values[locale];
    }
  };
  for (const [festivalId, festival] of childTables(festivals).toSorted(([left], [right]) =>
    compareStrings(left, right),
  )) {
    addFestival(festivalId, festival);
  }

  console.log(`  Festivals: ${Object.keys(result).length}`);
  return { festivals: result, localeNames };
};

export { extractFestivals, readFestivalDate };
