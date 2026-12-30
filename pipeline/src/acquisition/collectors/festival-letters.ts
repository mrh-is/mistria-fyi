import type { Source } from "#lib/types/acquisition.js";

import { tableAt } from "../../data-shapes.js";
import { readFestivalDate } from "../../extract/festivals.js";
import { toFestivalId } from "../../ids.js";
import type { ParsedGameData } from "../../parse/parse-fiddle.js";

type ReachDaySource = Extract<Source, { type: "reach_day" }>;

/** Josephine sends the festival decoration recipes on the morning of the festival. */
const FESTIVAL_LETTERS = new Map([["shooting_star_morning_letter", toFestivalId("shooting_star")]]);

/** Points a festival letter at its festival's date, once the two dates are confirmed to match. */
const withFestivalDate = <LetterSource extends Source>(
  letterId: string,
  source: LetterSource | ReachDaySource | undefined,
  fiddle: ParsedGameData,
): LetterSource | ReachDaySource | undefined => {
  const festivalId = FESTIVAL_LETTERS.get(letterId);
  if (festivalId === undefined) {
    return source;
  }
  if (source?.type !== "reach_day" || !("triggerDate" in source)) {
    throw new Error(`Letter "${letterId}" has no trigger date to match festival "${festivalId}"`);
  }
  const { triggerDate, ...rest } = source;
  const date = readFestivalDate(festivalId, tableAt(fiddle, "festivals", festivalId)?.date);
  if (
    triggerDate.day !== date.day ||
    triggerDate.season !== date.season ||
    triggerDate.year !== undefined
  ) {
    throw new Error(`Letter "${letterId}" date differs from festival "${festivalId}"`);
  }
  return { ...rest, festivalId };
};

export { withFestivalDate };
