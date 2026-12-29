/** The game's calendar, as saves record it: seconds since the first morning of the first year. */
import { seasonFromOrdinal } from "#lib/engine/domain-primitives.js";
import type { Season } from "#lib/types/tracker-data.js";

/** One in-game day on the save's calendar (`gamedata.date`): 24 hours, as `Time.gml` counts it. */
const GAME_DAY = 86_400;
const DAYS_PER_SEASON = 28;
const SEASONS_PER_YEAR = 4;

/** A date on the game's calendar, as the save records it. */
interface GameDate {
  /** 1 through 28. */
  readonly day: number;
  readonly season: Season;
  /** From 1. */
  readonly year: number;
}

/** The date `seconds` falls on. */
const gameDateAt = (seconds: number): GameDate => {
  const days = Math.floor(seconds / GAME_DAY);
  const seasons = Math.floor(days / DAYS_PER_SEASON);
  return {
    day: (days % DAYS_PER_SEASON) + 1,
    season: seasonFromOrdinal(seasons % SEASONS_PER_YEAR),
    year: Math.floor(seasons / SEASONS_PER_YEAR) + 1,
  };
};

export { DAYS_PER_SEASON, GAME_DAY, gameDateAt, SEASONS_PER_YEAR };
export type { GameDate };
