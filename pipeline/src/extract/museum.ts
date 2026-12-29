import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  MuseumWing,
  MuseumWingId,
  MuseumWingSet,
  MuseumWingSetId,
  TrackerData,
} from "#lib/types/tracker-data.js";
import { lookup, recordFromKeys } from "#lib/utils/record.js";

import {
  expectNonEmptyString,
  expectRecordArray,
  expectStringArray,
  tableAt,
} from "../data-shapes.js";
import { toItemId, toMuseumWingId, toMuseumWingSetId } from "../ids.js";
import type { Localizer } from "../localize/localize.js";
import { sourceFileFor } from "../parse/parse-fiddle.js";
import type { ParsedGameData } from "../parse/parse-fiddle.js";

/**
 * Projects museum wings and sets in the canonical UI display order. Object insertion order is only
 * a fallback when UI ordering is unavailable; ordered wing and set IDs absent from game data are skipped.
 */
const extractMuseum = (
  fiddle: ParsedGameData,
  localizer: Localizer,
): { localeNames: Record<LocaleCode, Record<string, string>>; museum: TrackerData["museum"] } => {
  const localeNames = recordFromKeys<LocaleCode, Record<string, string>>(LOCALE_CODES, () => ({}));
  const wings = tableAt(fiddle, "museum_wings");
  if (!wings) {
    return { localeNames, museum: {} };
  }

  const { setOrders, wingOrder } = readMuseumOrdering(fiddle);
  const orderedWingIds = wingOrder.length > 0 ? wingOrder : Object.keys(wings);

  const result: Record<MuseumWingId, MuseumWing> = {};

  const addWing = (wingId: string): void => {
    const wing = tableAt(wings, wingId);
    if (!wing) {
      return;
    }

    const rawSets = tableAt(wing, "sets");
    if (!rawSets) {
      return;
    }

    const setOrder = lookup(setOrders, wingId);
    const orderedSetIds = setOrder && setOrder.length > 0 ? setOrder : Object.keys(rawSets);

    const sourceFile = sourceFileFor(fiddle, `museum_wings.${wingId}`);

    const sets: Record<MuseumWingSetId, MuseumWingSet> = {};
    const addSet = (setId: string): void => {
      const set = tableAt(rawSets, setId);
      if (!set) {
        return;
      }

      const items = expectStringArray(set.items, {
        entityId: `${wingId}.${setId}`,
        fieldPath: "items",
        sourcePath: sourceFile,
      });

      sets[toMuseumWingSetId(setId)] = { items: items.map((id) => toItemId(id)) };
      const name = expectNonEmptyString(set.name, {
        entityId: `museum_wings.${wingId}.sets.${setId}`,
        fieldPath: "name",
        sourcePath: sourceFile,
      });
      const key = `${wingId}/sets/${setId}`;
      const { values } = localizer.localizeField({
        category: `museum_wings/${wingId}/sets`,
        classification: "localizable",
        englishValue: name,
        field: "name",
        id: setId,
      });
      for (const locale of LOCALE_CODES) {
        localeNames[locale][key] = values[locale];
      }
    };
    for (const setId of orderedSetIds) {
      addSet(setId);
    }

    result[toMuseumWingId(wingId)] = { sets };
    const name = expectNonEmptyString(wing.name, {
      entityId: `museum_wings.${wingId}`,
      fieldPath: "name",
      sourcePath: sourceFile,
    });
    const { values } = localizer.localizeField({
      category: "museum_wings",
      classification: "localizable",
      englishValue: name,
      field: "name",
      id: wingId,
    });
    for (const locale of LOCALE_CODES) {
      localeNames[locale][wingId] = values[locale];
    }
  };
  for (const wingId of orderedWingIds) {
    addWing(wingId);
  }

  const totalSets = Object.values(result).reduce(
    (total, wing) => total + Object.keys(wing.sets).length,
    0,
  );
  const totalItems = Object.values(result).reduce(
    (total, wing) =>
      total + Object.values(wing.sets).reduce((count, set) => count + set.items.length, 0),
    0,
  );
  console.log(
    `  Museum: ${Object.keys(result).length} wings, ${totalSets} sets, ${totalItems} items`,
  );
  return { localeNames, museum: result };
};

const readMuseumOrdering = (
  fiddle: ParsedGameData,
): {
  setOrders: Record<string, string[]>;
  wingOrder: string[];
} => {
  const ui = tableAt(fiddle, "ui");
  const menus = tableAt(ui, "menus");
  const standardMenus = tableAt(menus, "standard_menus");
  const museum = tableAt(standardMenus, "museum");
  if (!museum) {
    return { setOrders: {}, wingOrder: [] };
  }

  const sourceFile = sourceFileFor(fiddle, "ui.menus.standard_menus.museum");

  const rawWings = expectRecordArray(museum.wings, {
    fieldPath: "museum.wings",
    sourcePath: sourceFile,
  });
  const wingOrder: string[] = [];
  for (const entry of rawWings) {
    const wingId = entry.wing;
    if (typeof wingId !== "string") {
      throw new TypeError(`museum.wings entry lacks string wing in ${sourceFile}`);
    }
    wingOrder.push(wingId);
  }

  const setOrders: Record<string, string[]> = {};
  for (const wingId of wingOrder) {
    const orderKey = `${wingId}_order`;
    const rawOrder = museum[orderKey];
    setOrders[wingId] = expectStringArray(rawOrder, {
      entityId: wingId,
      fieldPath: orderKey,
      sourcePath: sourceFile,
    });
  }

  return { setOrders, wingOrder };
};

export { extractMuseum };
