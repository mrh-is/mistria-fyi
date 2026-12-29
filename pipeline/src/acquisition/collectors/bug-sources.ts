import type { Stateful } from "#lib/utils/mutable.js";
import { isNonEmptyArray } from "#lib/utils/record.js";

import { childTables, tableAt } from "../../data-shapes.js";
import { toItemId, toLocationId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";
import type { SourceAccumulator } from "../source-accumulator.js";
import { buildNaturalAvailability, parseLimit } from "./natural-availability.js";

const collectBugSources = (
  fiddle: ParsedGameData,
  accumulator: Stateful<SourceAccumulator<"items">>,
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

export { collectBugSources };
