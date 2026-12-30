/** The game's calendar, as saves record it: seconds since the first morning of the first year. */
import { seasonFromOrdinal, seasonOrdinal } from "#lib/engine/domain-primitives.js";
import type { Season } from "#lib/types/tracker-data.js";

/** One in-game day on the save's calendar (`gamedata.date`): 24 hours, as `Time.gml` counts it. */
const GAME_DAY = 86_400;
const DAYS_PER_WEEK = 7;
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

const gameDayOfYear = ({ day, season }: Pick<GameDate, "day" | "season">): number =>
  seasonOrdinal(season) * DAYS_PER_SEASON + day;

const gameDaysBetween = (from: GameDate, to: GameDate): number =>
  (to.year - from.year) * DAYS_PER_SEASON * SEASONS_PER_YEAR +
  gameDayOfYear(to) -
  gameDayOfYear(from);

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

export {
  DAYS_PER_SEASON,
  DAYS_PER_WEEK,
  GAME_DAY,
  gameDateAt,
  gameDayOfYear,
  gameDaysBetween,
  SEASONS_PER_YEAR,
};
export type { GameDate };
