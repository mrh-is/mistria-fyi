import { trackerData, trackerIndex } from "#lib/data/index.js";
import type { DayContext } from "#lib/engine/availability.js";
import { getPartnerId } from "#lib/engine/relationships.js";
import type { UserProgressionState } from "#lib/engine/visibility.js";
import type { WorldDay } from "#lib/engine/world-state.js";
import type { MuseumWingId, TrackerData, VillagerId } from "#lib/types/tracker-data.js";
import type { ProgressState } from "#lib/types/user-progress.js";
import type { DeepReadonly } from "#lib/utils/deep-readonly.js";
import { recordValues } from "#lib/utils/record.js";

const MAX_HEART_LEVEL = 10;
const MAX_SKILL_LEVEL = 60;

// ─── Types ──────────────────────────────────────────────────────────

interface CategoryProgress {
  /** Finished steps, whatever the filters show. */
  completed: number;
  /** Finished steps the filters show. */
  completedShown: number;
  /** Unfinished steps doable today through a source the filters show. */
  todo: number;
  /** Every step, whatever the filters show. */
  total: number;
  /** Unfinished steps the filters show that aren't doable today. */
  waiting: number;
}

/** Why `normalizeLevel` changed or rejected its input; absent when the value was already valid. */
type LevelIssue = "above-max" | "negative" | "not-a-number";

// ─── Helpers ────────────────────────────────────────────────────────

interface NormalizedLevel {
  issue?: LevelIssue;
  value: number;
}

/** What category projections read: progress, & what decides whether a row is doable today. */
interface ProgressContext extends DayContext {
  progress: DeepReadonly<ProgressState>;
}

const createProgressContext = (
  progress: DeepReadonly<ProgressState>,
  progressionState: UserProgressionState,
  worldState: WorldDay,
): ProgressContext => {
  const museum: Partial<TrackerData["museum"]> = trackerData.museum;
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the game's own ID; the Partial type makes a missing wing undefined
  const archaeology = museum["archaeology" as MuseumWingId];
  return {
    acquiredItems: {
      get: (id) => {
        const canonical = trackerIndex.memberToCanonicalAlmanacId.get(id);
        return canonical === undefined ? undefined : progress.almanac.has(canonical);
      },
    },
    festivals: trackerData.festivals,
    mines: trackerData.mines,
    progress,
    progressionState,
    // The museum installs the replicator after the first complete Archaeology set.
    replicatorUnlocked: recordValues(archaeology?.sets ?? {}).some(
      ({ items }) => items.length > 0 && items.every((id) => progress.museum.has(id)),
    ),
    worldState,
  };
};

/**
 * Clamp a level into `[0, max]` after flooring. Nonfinite input collapses to 0. Every state
 * ingress that installs a level (setters, additive merge, native save extraction) routes through
 * this so the canonical state never holds a value the normal controls could not produce.
 */
const clampLevel = (level: number, max: number): number => normalizeLevel(level, max).value;

const clampMineFloor = (floor: number): number => clampLevel(floor, getMaxMineFloor());

const clampRenownLevel = (level: number): number => clampLevel(level, getMaxRenownLevel());

const getMaxMineFloor = (): number => {
  const lastBiome = trackerData.mines.biomes.at(-1);
  if (!lastBiome) {
    throw new Error("Tracker data has no mine biomes");
  }
  return lastBiome.floors.end;
};

const getMaxRenownLevel = (): number => {
  const lastRank = trackerData.renown.townRanks.at(-1);
  if (!lastRank) {
    throw new Error("Tracker data has no town ranks");
  }
  return lastRank.levels.end;
};

const isVillagerComplete = (
  villagerId: VillagerId,
  completed: DeepReadonly<ProgressState>,
): boolean => {
  const level = completed.heartLevels[villagerId] ?? 0;
  return level >= MAX_HEART_LEVEL && isRelationshipSettled(villagerId, completed);
};

/**
 * Normalize an untrusted level into its finite domain `[0, max]`:
 *
 * - wrong type or nonfinite → `0`, issue `"not-a-number"`
 * - fractional → floored silently (the game stores whole levels; a fraction is harmless drift)
 * - negative (after flooring) → `0`, issue `"negative"`
 * - above `max` → `max`, issue `"above-max"`
 *
 * Callers decide whether an issue is a warning (native save import, which accepts usable facts)
 * or a rejection (backup restore, which requires the whole document to be valid).
 */
const normalizeLevel = (level: unknown, max: number): NormalizedLevel => {
  if (typeof level !== "number" || !Number.isFinite(level)) {
    return { issue: "not-a-number", value: 0 };
  }
  const floored = Math.floor(level);
  if (floored < 0) {
    return { issue: "negative", value: 0 };
  }
  if (floored > max) {
    return { issue: "above-max", value: max };
  }
  return { value: floored };
};

/**
 * A non-dateable Villager has nothing to settle. A dateable one settles as platonic, as dating
 * when someone else is the partner, or as married once the household declares its child choice.
 */
const isRelationshipSettled = (
  villagerId: VillagerId,
  completed: DeepReadonly<ProgressState>,
): boolean => {
  if (!trackerData.villagers[villagerId].dateable) {
    return true;
  }
  const relationship = completed.villagerRelationships[villagerId] ?? "undecided";
  if (relationship === "platonic") {
    return true;
  }
  const partner = getPartnerId(completed.villagerRelationships);
  if (relationship === "romantic" && partner !== null && partner !== villagerId) {
    return true;
  }
  if (relationship === "married") {
    return completed.childChoice !== "undeclared";
  }
  return false;
};

export {
  clampLevel,
  clampMineFloor,
  clampRenownLevel,
  createProgressContext,
  getMaxMineFloor,
  getMaxRenownLevel,
  isRelationshipSettled,
  isVillagerComplete,
  MAX_HEART_LEVEL,
  MAX_SKILL_LEVEL,
  normalizeLevel,
};
export type { CategoryProgress, LevelIssue, NormalizedLevel, ProgressContext };
