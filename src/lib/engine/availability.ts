import { trackerData } from "#lib/data/index.js";
import type { WorldDay } from "#lib/engine/world-state.js";
import type { AvailabilityCondition, Source } from "#lib/types/acquisition.js";
import type { QuestId, QuestType, TrackerData } from "#lib/types/tracker-data.js";
import type { VisibilityCondition } from "#lib/types/visibility.js";
import { mapNonEmpty, recordEntries, recordKeys } from "#lib/utils/record.js";

import { evaluateAvailabilityCondition, extractDisplayBadges } from "./availability-condition.js";
import type { AvailabilityContext, DisplayBadges } from "./availability-condition.js";
import { isConditionVisible } from "./visibility/conditions.js";
import type { UserProgressionState } from "./visibility/conditions.js";

const questTypeById = new Map<QuestId, QuestType>();
for (const [type, quests] of recordEntries(trackerData.quests)) {
  for (const questId of recordKeys(quests)) {
    questTypeById.set(questId, type);
  }
}

/** What decides whether a row is doable: today's season & weather, & the player's recorded progress. */
interface DayContext {
  acquiredItems?: AvailabilityContext["acquiredItems"];
  festivals?: Partial<TrackerData["festivals"]>;
  mines?: {
    biomes: TrackerData["mines"]["biomes"];
    monsters: Partial<TrackerData["mines"]["monsters"]>;
  };
  /** Derived without "Show spoilers", which only changes what the spoiler UI reveals. */
  progressionState: UserProgressionState;
  replicatorUnlocked?: boolean;
  worldState: WorldDay;
}

/** A row whose availability is decided by its sources & its own spoiler gate. */
interface AvailabilityRow {
  sources: readonly Source[];
  visibility?: VisibilityCondition;
}

/** Which sources a page's filters show; omitted, every source shows. */
type ShowsSource = (source: Source) => boolean;

interface SourceDisclosure {
  hiddenCount: number;
  visibleSources: Source[];
}

/** Separate visible sources from spoiler-gated ones without consulting date or availability. */
const getSourceDisclosure = (
  sources: readonly Source[],
  state: UserProgressionState,
): SourceDisclosure => {
  const visibleSources = sources.filter((source) => isSourceVisible(source, state));
  return { hiddenCount: sources.length - visibleSources.length, visibleSources };
};

/** Whether all spoiler gates attached to a source and its related entities have opened. */
const isSourceVisible = (source: Source, state: UserProgressionState): boolean => {
  if ("visibility" in source && !isConditionVisible(source.visibility, state)) {
    return false;
  }
  if (
    "storeId" in source &&
    source.storeId !== undefined &&
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- IDs are branded strings, so the lookup can miss.
    !isConditionVisible(trackerData.stores[source.storeId]?.visibility, state)
  ) {
    return false;
  }
  if (
    "villagerId" in source &&
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- IDs are branded strings, so the lookup can miss.
    !isConditionVisible(trackerData.villagers[source.villagerId]?.visibility, state)
  ) {
    return false;
  }
  return isQuestSourceVisible(source, state);
};

const isQuestSourceVisible = (source: Source, state: UserProgressionState): boolean => {
  if (source.type !== "quest") {
    return true;
  }
  const type = questTypeById.get(source.questId);
  return (
    !type ||
    (isConditionVisible(trackerData.quests[type][source.questId].visibility, state) &&
      isConditionVisible(trackerData.categoryVisibility[type], state))
  );
};

/**
 * Whether the player can act on a row today. A locked row never can. A row without sources always
 * can; any other row needs a visible, doable source among those the filters show (#501), so a
 * hidden shop can't keep a spring insect doable in summer.
 */
const isDoableToday = (
  row: AvailabilityRow,
  ctx: DayContext,
  showsSource: ShowsSource = () => true,
): boolean => {
  if (!isConditionVisible(row.visibility, ctx.progressionState)) {
    return false;
  }
  if (row.sources.length === 0) {
    return true;
  }
  return row.sources.some((source) => showsSource(source) && isSourceDoable(source, ctx));
};

/** Whether a row stays on the page under the filters. A row without sources always does. */
const isRowShown = (sources: readonly Source[], showsSource: ShowsSource = () => true): boolean =>
  sources.length === 0 || sources.some((source) => showsSource(source));

/**
 * Whether one source works today. It doesn't while it's locked, while a progress gate the app
 * records is unmet, or out of the current season or weather. Gates the app can't evaluate (game
 * predicates, date unlocks) count as met, & time of day never counts against it.
 */
const isSourceDoable = (source: Source, ctx: DayContext): boolean => {
  if (!isSourceVisible(source, ctx.progressionState)) {
    return false;
  }
  const mineFloor = sourceMineFloor(source, ctx.mines);
  if (mineFloor !== undefined && ctx.progressionState.mineFloor < mineFloor) {
    return false;
  }
  return (
    isFestivalDateDoable(source, ctx) &&
    isReplicatorDoable(source, ctx) &&
    isAvailabilityDoable(getAvailabilityCondition(source), ctx)
  );
};

const isFestivalDateDoable = (source: Source, ctx: DayContext): boolean => {
  if (source.type !== "festival" && source.type !== "festival_activity") {
    return true;
  }
  const date = ctx.festivals?.[source.festivalId]?.date;
  return (
    !date ||
    (date.season === ctx.worldState.season &&
      (ctx.worldState.day === undefined || date.day === ctx.worldState.day))
  );
};

const isReplicatorDoable = (source: Source, ctx: DayContext): boolean =>
  source.type !== "artifact_replicator" ||
  (ctx.replicatorUnlocked !== false &&
    isAvailabilityDoable({ itemId: source.originalItemId, type: "itemAcquired" }, ctx, {
      acquiredItems: ctx.acquiredItems,
    }));

const sourceMineFloor = (source: Source, mines: DayContext["mines"]): number | undefined => {
  if (!mines) {
    return undefined;
  }
  const { biomes } = mines;
  if (source.type === "monster") {
    return monsterMineFloor(source, mines);
  }
  if (source.type === "mine" || source.type === "mine_fish") {
    return source.biomeId === undefined
      ? biomes.at(0)?.floors.start
      : biomes.find(({ id }) => id === source.biomeId)?.floors.start;
  }
  return undefined;
};

const monsterMineFloor = (
  source: Extract<Source, { type: "monster" }>,
  { biomes, monsters }: NonNullable<DayContext["mines"]>,
): number | undefined => {
  const spawnBiomes = monsters[source.monsterId]?.biomes;
  if (spawnBiomes) {
    return biomes.find(({ id }) => spawnBiomes.includes(id))?.floors.start;
  }
  // These two Clods have drop records but no confirmed spawn biome (#622).
  if (
    source.monsterId === "any" ||
    source.monsterId === "mistrilclod" ||
    source.monsterId === "rockclod_purple"
  ) {
    return biomes.at(0)?.floors.start;
  }
  return undefined;
};

/** Evaluate row-level requirements with the same day policy as acquisition sources. */
const isAvailabilityDoable = (
  condition: AvailabilityCondition | undefined,
  ctx: DayContext,
  facts: Pick<AvailabilityContext, "acquiredItems"> = {},
): boolean => {
  if (!condition) {
    return true;
  }
  const availability = assumeIgnoredLeavesMet(condition, false);
  const day = { ...progressContext(ctx.progressionState), ...ctx.worldState, ...facts };
  return evaluateAvailabilityCondition(availability, day) !== false;
};

// ─── Source-level availability ──────────────────────────────────────

/**
 * Get a merged, deduplicated set of display badges from a list of sources.
 */
const getDisplayBadges = (sources: Source[]): DisplayBadges => {
  const merged: DisplayBadges = {};
  const mergeBadges = (source: Source): void => {
    const availability = getAvailabilityCondition(source);
    if (!availability) {
      return;
    }
    const badges = extractDisplayBadges(availability);
    if (badges.seasons && !merged.seasons) {
      merged.seasons = badges.seasons;
    }
    if (badges.weathers && !merged.weathers) {
      merged.weathers = badges.weathers;
    }
    if (badges.timeRange && !merged.timeRange) {
      merged.timeRange = badges.timeRange;
    }
  };
  for (const source of sources) {
    mergeBadges(source);
  }
  return merged;
};

/**
 * Rewrites the leaves the row rule ignores (time of day, & gates the app can't evaluate) so they
 * read as met: "always" where they appear plainly, & "never" under an odd number of negations.
 */
const assumeIgnoredLeavesMet = (
  condition: AvailabilityCondition,
  negated: boolean,
): AvailabilityCondition => {
  switch (condition.type) {
    case "all":
    case "any": {
      return {
        conditions: mapNonEmpty(condition.conditions, (child) =>
          assumeIgnoredLeavesMet(child, negated),
        ),
        type: condition.type,
      };
    }
    case "dateUnlocked":
    case "gamePredicate":
    case "time": {
      return negated ? { condition: { type: "always" }, type: "not" } : { type: "always" };
    }
    case "always":
    case "hasUpperFloor":
    case "heartLevel":
    case "isDating":
    case "itemAcquired":
    case "mineFloor":
    case "perkUnlocked":
    case "quest":
    case "reachedSeason":
    case "renownLevel":
    case "season":
    case "skillLevel":
    case "weather": {
      return condition;
    }
    case "not": {
      return { condition: assumeIgnoredLeavesMet(condition.condition, !negated), type: "not" };
    }
  }
};

/**
 * Source variants that carry no `SourceDetails` (e.g. `{ type: "default" }`) have no
 * `availability` field at all, so it can't be accessed directly on the union type.
 */
const getAvailabilityCondition = (source: Source): AvailabilityCondition | undefined =>
  "availability" in source ? source.availability : undefined;

/**
 * The progress facts the app records, as evaluator lookups. Unrecorded levels are zero & quests
 * outside the player's reach are "unavailable", so neither reads as an unknown, met gate.
 */
const progressContext = (state: UserProgressionState): AvailabilityContext => ({
  hasUpperFloor: state.hasUpperFloor,
  heartLevels: { get: (villagerId) => state.heartLevels[villagerId] ?? 0 },
  isDating: state.isDating,
  mineFloor: state.mineFloor,
  questStates: { get: (questId) => state.questVisibility[questId] },
  reachedSeason: state.reachedSeason,
  renown: state.renown,
  skillLevels: { get: (skillId) => state.skillLevels[skillId] ?? 0 },
  unlockedPerks: state.unlockedPerks,
});

export {
  getDisplayBadges,
  getSourceDisclosure,
  isAvailabilityDoable,
  isDoableToday,
  isRowShown,
  isSourceDoable,
  isSourceVisible,
};
export type { AvailabilityRow, DayContext, ShowsSource, SourceDisclosure };
