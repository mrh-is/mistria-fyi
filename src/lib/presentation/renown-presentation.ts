import type { TownRank } from "#lib/types/tracker-data.js";
import { townRankColor } from "#lib/utils/palette.js";
import { FULL_PERCENT } from "#lib/utils/units.js";

type RankState = "completed" | "current" | "upcoming";

const getRankState = (level: number, rank: TownRank): RankState => {
  if (level < rank.levels.start) {
    return "upcoming";
  }
  if (level > rank.levels.end) {
    return "completed";
  }
  return "current";
};

interface RenownPresentation {
  readonly currentRank: TownRank;
  readonly currentRankIndex: number;
  readonly isMaxed: boolean;
  /** Levels the player has completed inside the current rank. */
  readonly levelsIntoRank: number;
  readonly maxLevel: number;
  readonly overallPercent: number;
  readonly rankColor: string;
  /** How many levels the current rank spans. */
  readonly rankLevelSpan: number;
  readonly rankPercent: number;
}

const getRenownPresentation = (level: number, ranks: readonly TownRank[]): RenownPresentation => {
  const maxLevel = ranks.at(-1)?.levels.end ?? 0;
  const currentRankIndex = Math.max(
    ranks.findLastIndex((rank) => getRankState(level, rank) === "current"),
    0,
  );
  const currentRank = ranks[currentRankIndex];
  const rankLevelSpan = Math.max(currentRank.levels.end - currentRank.levels.start + 1, 1);
  const levelsIntoRank = Math.max(level - currentRank.levels.start, 0);

  return {
    currentRank,
    currentRankIndex,
    isMaxed: level >= maxLevel,
    levelsIntoRank,
    maxLevel,
    overallPercent:
      maxLevel > 0 ? Math.min(Math.max((level / maxLevel) * FULL_PERCENT, 0), FULL_PERCENT) : 0,
    rankColor: townRankColor(currentRankIndex),
    rankLevelSpan,
    rankPercent: Math.min((levelsIntoRank / rankLevelSpan) * FULL_PERCENT, FULL_PERCENT),
  };
};

export { getRankState, getRenownPresentation };
export type { RankState, RenownPresentation };
