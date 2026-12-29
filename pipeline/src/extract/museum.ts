import { LOCALE_CODES } from "#lib/types/locale.js";
import type { LocaleCode } from "#lib/types/locale.js";
import type {
  MuseumWing,
  MuseumWingId,
  MuseumWingSet,
  MuseumWingSetId,
  TrackerData,
} from "#lib/types/tracker-data.js";
import type { Mutable } from "#lib/utils/mutable.js";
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

const localizeMuseumSet = (
  {
    wingId,
    setId,
    set,
    sourceFile,
  }: Readonly<{
    set: Readonly<Record<string, unknown>>;
    setId: string;
    sourceFile: string;
    wingId: string;
  }>,
  localizer: Localizer,
  localeNames: Mutable<Record<LocaleCode, Record<string, string>>>,
): void => {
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

const readMuseumSets = (
  {
    wingId,
    rawSets,
    setOrders,
    fiddle,
  }: Readonly<{
    fiddle: ParsedGameData;
    rawSets: Readonly<Record<string, unknown>>;
    setOrders: Readonly<Record<string, readonly string[]>>;
    wingId: string;
  }>,
  localizer: Localizer,
  localeNames: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>>,
) => {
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
    localizeMuseumSet({ set, setId, sourceFile, wingId }, localizer, localeNames);
  };
  for (const setId of orderedSetIds) {
    addSet(setId);
  }
  return { sets, sourceFile };
};

const localizeMuseumWing = (
  {
    wingId,
    wing,
    sourceFile,
  }: Readonly<{ sourceFile: string; wing: Readonly<Record<string, unknown>>; wingId: string }>,
  localizer: Localizer,
  localeNames: Mutable<Record<LocaleCode, Record<string, string>>>,
): void => {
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

const logMuseumCounts = (result: Readonly<Record<MuseumWingId, MuseumWing>>): void => {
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
};

const collectMuseumWings = (
  { fiddle, wings }: Readonly<{ fiddle: ParsedGameData; wings: Readonly<Record<string, unknown>> }>,
  localizer: Localizer,
  localeNames: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>>,
): TrackerData["museum"] => {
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

    const { sets, sourceFile } = readMuseumSets(
      { fiddle, rawSets, setOrders, wingId },
      localizer,
      localeNames,
    );

    result[toMuseumWingId(wingId)] = { sets };
    localizeMuseumWing({ sourceFile, wing, wingId }, localizer, localeNames);
  };
  for (const wingId of orderedWingIds) {
    addWing(wingId);
  }
  return result;
};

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

  const result = collectMuseumWings({ fiddle, wings }, localizer, localeNames);

  logMuseumCounts(result);
  return { localeNames, museum: result };
};

const readMuseumWingOrder = (
  museum: Readonly<Record<string, unknown>>,
  sourceFile: string,
): string[] => {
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
  return wingOrder;
};

const readMuseumSetOrders = (
  museum: Readonly<Record<string, unknown>>,
  sourceFile: string,
  wingOrder: readonly string[],
): Record<string, string[]> => {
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
  return setOrders;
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

  const wingOrder = readMuseumWingOrder(museum, sourceFile);

  const setOrders = readMuseumSetOrders(museum, sourceFile, wingOrder);
  return { setOrders, wingOrder };
};

export { extractMuseum };
