import type { Stateful } from "#lib/utils/mutable.js";

import { optionalField, tableAt, tablesIn } from "../../data-shapes.js";
import { toActivityId, toCosmeticId, toFestivalId, toItemId, toPerkId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";

const collectMistSightSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
  cosmeticAccumulator?: Stateful<SourceAccumulator<"cosmetics">>,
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
  accumulator: Stateful<SourceAccumulator<"items">>,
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

export { collectMistSightSources, collectPumpkinPatchSources };
