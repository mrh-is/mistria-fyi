import { SEASONS } from "#lib/types/tracker-data.js";
import type { Season } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import { isNonEmptyArray, isRecord } from "#lib/utils/record.js";

import {
  childTables,
  optionalField,
  optionalString,
  stringsIn,
  tableAt,
  tablesIn,
} from "../../data-shapes.js";
import type { PipelineDiagnostics } from "../../diagnostics.js";
import { forEachItem } from "../../extractor-helpers.js";
import {
  toActivityId,
  toCosmeticId,
  toFestivalId,
  toItemId,
  toLocationId,
  toPerkId,
} from "../../ids.js";
import { MINE_SUBCAT_TO_BIOME } from "../../overrides/game-facts.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import { buildNaturalAvailability, parseLimit } from "./natural-availability.js";

const collectBugSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const bugs = tableAt(fiddle, "bugs");
  if (!bugs) {
    return;
  }

  const realBugs = childTables(bugs).filter(([bugId]) => bugId !== "default");
  for (const [bugId, data] of realBugs) {
    const availability = buildNaturalAvailability(data);
    const locations = parseLimit(data, "locations");
    const locationIds = locations?.map((location) => toLocationId(location));

    accumulator.add(toItemId(bugId), {
      ...(availability ? { availability } : {}),
      ...(locationIds && isNonEmptyArray(locationIds) ? { locationIds } : {}),
      type: "bug_catch",
    });
  }
};

const collectUnseasonedForage = (
  forageables: Record<string, unknown>,
  accumulator: SourceAccumulator<"items">,
): void => {
  const seasons = new Set<string>(SEASONS);

  const addUnseasonedForage = (key: string, data: unknown): void => {
    if (seasons.has(key)) {
      return;
    }
    if (!Array.isArray(data)) {
      return;
    }
    for (const entry of data) {
      const itemId = typeof entry === "string" ? entry : undefined;
      if (hasText(itemId)) {
        accumulator.add(toItemId(itemId), { type: "forage" });
      }
    }
  };
  for (const [key, data] of Object.entries(forageables)) {
    addUnseasonedForage(key, data);
  }
};

const collectSeasonalForage = (
  forageables: Record<string, unknown>,
  accumulator: SourceAccumulator<"items">,
): void => {
  const addSeasonForage = (season: Season): void => {
    const seasonData = tableAt(forageables, season);
    if (!seasonData) {
      return;
    }

    const rarityGroups = Object.values(seasonData).filter((rarityGroup) =>
      Array.isArray(rarityGroup),
    );
    for (const rarityGroup of rarityGroups) {
      for (const entry of rarityGroup) {
        const itemId = forageEntryItemId(entry);
        if (hasText(itemId)) {
          accumulator.add(toItemId(itemId), {
            availability: { seasons: [season], type: "season" },
            type: "forage",
          });
        }
      }
    }
  };
  for (const season of SEASONS) {
    addSeasonForage(season);
  }
};

const collectForageSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const forageables = tableAt(fiddle, "forageables");
  if (!forageables) {
    return;
  }

  collectUnseasonedForage(forageables, accumulator);

  collectSeasonalForage(forageables, accumulator);
};

const collectMineForageableSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  diagnostics: PipelineDiagnostics,
): void => {
  forEachItem(fiddle, (itemId, item, { subCategory: subCat, topCategory: topCat }) => {
    const tags = stringsIn(item.tags);

    if (!tags.includes("mines_forageable")) {
      return;
    }

    const biomeId = topCat === "mines" ? MINE_SUBCAT_TO_BIOME[subCat] : undefined;
    if (biomeId === undefined) {
      diagnostics.add({
        fieldPath: `items.${topCat}.${subCat}.${itemId}`,
        kind: "biome-less-forageable",
        message: `mines_forageable "${itemId}" has no biome mapping (${topCat}/${subCat})`,
        targetId: itemId,
      });
      return;
    }

    accumulator.add(toItemId(itemId), { biomeId, type: "mine" });
  });
};

const collectMistSightSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
  cosmeticAccumulator?: SourceAccumulator<"cosmetics">,
): void => {
  const misc = tableAt(fiddle, "misc");
  const table = misc?.mist_sight_table;
  if (!Array.isArray(table)) {
    return;
  }

  for (const entry of tablesIn(table)) {
    if (entry.item_id === "cosmetic" && typeof entry.inner_data === "string") {
      cosmeticAccumulator?.add(toCosmeticId(entry.inner_data), {
        perkId: toPerkId("mist_sight"),
        type: "perk",
      });
    } else if (typeof entry.item_id === "string" && entry.item_id !== "unidentified_artifact") {
      accumulator.add(toItemId(entry.item_id), {
        perkId: toPerkId("mist_sight"),
        type: "perk",
      });
    }
  }
};

const collectPumpkinPatchSources = (
  fiddle: ParsedGameData,
  accumulator: SourceAccumulator<"items">,
): void => {
  const misc = tableAt(fiddle, "misc");
  const options = misc?.pumpkin_patch_options;
  if (!Array.isArray(options)) {
    return;
  }

  for (const entry of tablesIn(options)) {
    const itemId = optionalField(entry, "item", toItemId);
    if (itemId !== undefined) {
      accumulator.add(itemId, {
        activityId: toActivityId("pumpkin_patch"),
        availability: { seasons: ["fall"], type: "season" as const },
        festivalId: toFestivalId("harvest"),
        type: "festival_activity",
      });
    }
  }
};

const forageEntryItemId = (entry: unknown): string | undefined => {
  if (typeof entry === "string") {
    return entry;
  }
  if (isRecord(entry)) {
    return optionalString(entry, "item");
  }
  return undefined;
};

export {
  collectBugSources,
  collectForageSources,
  collectMineForageableSources,
  collectMistSightSources,
  collectPumpkinPatchSources,
};
