import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type { LocationId } from "#lib/types/tracker-data.js";
import { recordFromKeys } from "#lib/utils/record.js";

import { tableAt, tableEntries } from "../data-shapes.js";
import { toLocationId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

const readLocationNames = (fiddle: ParsedGameData): [string, unknown][] => {
  const locations = tableAt(fiddle, "locations");
  if (!locations) {
    throw new Error("The fiddle has no locations table");
  }
  return tableEntries(locations).map(([id, location]) => [id, location.name]);
};

/**
 * Localized names for every `locations.toml` entry that carries one. Unnamed entries (`farm`,
 * interiors, & the like) have no `locations/<id>/name` key; the app names the few that sources
 * reference itself. `default` holds the game's placeholder name and is skipped.
 */
const extractLocationNames = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): Record<LocaleCode, Record<LocationId, string>> => {
  const localeNames = recordFromKeys<LocaleCode, Record<LocationId, string>>(
    LOCALE_CODES,
    () => ({}),
  );
  const addLocation = (id: string, name: unknown): void => {
    if (typeof name !== "string") {
      return;
    }
    const { values } = localizer.localizeField({
      category: "locations",
      classification: "localizable",
      englishValue: name,
      field: "name",
      id,
    });
    for (const locale of LOCALE_CODES) {
      localeNames[locale][toLocationId(id)] = values[locale];
    }
  };
  for (const [id, name] of readLocationNames(fiddle)) {
    addLocation(id, name);
  }

  console.log(`  Location names: ${Object.keys(localeNames.en).length}`);
  return localeNames;
};

export { extractLocationNames, readLocationNames };
