import { SEASONS } from "#lib/types/tracker-data.js";
import type { Season } from "#lib/types/tracker-data.js";
import { hasText } from "#lib/utils/has-text.js";
import type { Stateful } from "#lib/utils/mutable.js";
import { isRecord } from "#lib/utils/record.js";

import { optionalString, stringsIn, tableAt } from "../../data-shapes.js";
import type { PipelineDiagnostics } from "../../diagnostics.js";
import { forEachItem } from "../../extractor-helpers.js";
import { toItemId } from "../../ids.js";
import { MINE_SUBCAT_TO_BIOME } from "../../overrides/game-facts.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";

const collectUnseasonedForage = (
  forageables: Readonly<Record<string, unknown>>,
  accumulator: Stateful<SourceAccumulator<"items">>,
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
  forageables: Readonly<Record<string, unknown>>,
  accumulator: Stateful<SourceAccumulator<"items">>,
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
  accumulator: Stateful<SourceAccumulator<"items">>,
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
  accumulator: Stateful<SourceAccumulator<"items">>,
  diagnostics: Stateful<PipelineDiagnostics>,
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

const forageEntryItemId = (entry: unknown): string | undefined => {
  if (typeof entry === "string") {
    return entry;
  }
  if (isRecord(entry)) {
    return optionalString(entry, "item");
  }
  return undefined;
};

export { collectForageSources, collectMineForageableSources };
